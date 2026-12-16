import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeCrypto, NodeFileSystem, NodePath } from "@effect/platform-node";
import type * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as Result from "effect/Result";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it } from "vitest";

import type { Archiver } from "@packall/core";
import {
	Layout,
	Layouts,
	platformTargets,
	strictTls,
	TransportFailureVisibility,
} from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { parseLockfile, parseNpmrc } from "@packall/npm";
import { layerNpmrc } from "@packall/npm/node";
import { npmPlugin, Npmrc, npmSettings } from "@packall/npm/plugin";
import { Plugin, Setting, Transport } from "@packall/plugin";
import { PypiEcosystem, SIMPLE_JSON } from "@packall/pypi";
import { pypiPlugin, pypiSettings } from "@packall/pypi/plugin";
import { checkFileGuides, storePlugin } from "./file-guides.js";

const NPM_MAIN = "https://npm-main.example/";
const NPM_ACME = "https://npm-acme.example/";
const NPM_FALLBACK = "https://npm-fallback.example/";
const PYPI_PRIMARY = "https://pypi-primary.example/simple/";
const PYPI_FALLBACK = "https://pypi-fallback.example/simple/";
const FILES_ORIGIN = "https://files.example/";

const encoder = new TextEncoder();

const sha512Sri = (bytes: Uint8Array): string =>
	`sha512-${createHash("sha512").update(bytes).digest("base64")}`;

const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

type NpmPackageFixture = {
	readonly registry: string;
	readonly name: string;
	readonly version: string;
	readonly bytes: Uint8Array<ArrayBuffer>;
	readonly auth?: string;
	readonly tarballUrl?: string;
	readonly optionalDependencies?: Readonly<Record<string, string>>;
	readonly peerDependencies?: Readonly<Record<string, string>>;
	readonly os?: ReadonlyArray<string>;
};

type PypiPackageFixture = {
	readonly index: string;
	readonly name: string;
	readonly version: string;
	readonly filename: string;
	readonly bytes: Uint8Array<ArrayBuffer>;
	readonly requiresDist?: ReadonlyArray<string>;
};

const bytesOf = (text: string): Uint8Array<ArrayBuffer> => {
	const encoded = encoder.encode(text);
	const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));
	copy.set(encoded);
	return copy;
};

const buildMockNetwork = (
	npmPackages: ReadonlyArray<NpmPackageFixture>,
	pypiPackages: ReadonlyArray<PypiPackageFixture>,
) => {
	const requests: Array<{ readonly url: string; readonly auth: string | undefined }> = [];
	const npmByUrl = new Map<string, { readonly packument: string; readonly auth?: string }>();
	const binaryByUrl = new Map<
		string,
		{ readonly bytes: Uint8Array<ArrayBuffer>; readonly auth?: string }
	>();
	const pypiByUrl = new Map<string, string>();

	for (const pkg of npmPackages) {
		const encodedName = pkg.name.startsWith("@")
			? pkg.name.replace("/", "%2f")
			: encodeURIComponent(pkg.name);
		const fileName = `${pkg.name.replace(/^@[^/]+\//, "")}-${pkg.version}.tgz`;
		const canonicalTarball = `${pkg.registry}${pkg.name}/-/${fileName}`;
		const advertisedTarball = pkg.tarballUrl ?? canonicalTarball;

		npmByUrl.set(`${pkg.registry}${encodedName}`, {
			auth: pkg.auth,
			packument: JSON.stringify({
				name: pkg.name,
				"dist-tags": { latest: pkg.version },
				versions: {
					[pkg.version]: {
						name: pkg.name,
						version: pkg.version,
						...(pkg.optionalDependencies === undefined
							? {}
							: { optionalDependencies: pkg.optionalDependencies }),
						...(pkg.peerDependencies === undefined
							? {}
							: { peerDependencies: pkg.peerDependencies }),
						...(pkg.os === undefined ? {} : { os: pkg.os }),
						dist: {
							tarball: advertisedTarball,
							integrity: sha512Sri(pkg.bytes),
						},
					},
				},
			}),
		});
		binaryByUrl.set(canonicalTarball, { bytes: pkg.bytes, auth: pkg.auth });
	}

	for (const pkg of pypiPackages) {
		const wheelUrl = `${FILES_ORIGIN}${pkg.filename}`;
		const metadataLines = [
			"Metadata-Version: 2.1",
			`Name: ${pkg.name}`,
			`Version: ${pkg.version}`,
			...(pkg.requiresDist ?? []).map((dep) => `Requires-Dist: ${dep}`),
			"",
		];
		const metadataBytes = bytesOf(metadataLines.join("\n"));
		pypiByUrl.set(
			`${pkg.index}${pkg.name}/`,
			JSON.stringify({
				meta: { "api-version": "1.1" },
				name: pkg.name,
				files: [
					{
						filename: pkg.filename,
						url: wheelUrl,
						hashes: { sha256: sha256Hex(pkg.bytes) },
						"core-metadata": { sha256: sha256Hex(metadataBytes) },
						size: pkg.bytes.byteLength,
					},
				],
			}),
		);
		binaryByUrl.set(wheelUrl, { bytes: pkg.bytes });
		binaryByUrl.set(`${wheelUrl}.metadata`, { bytes: metadataBytes });
	}

	const client = HttpClient.make((request) => {
		const auth = request.headers["authorization"];
		requests.push({ url: request.url, auth });

		const npmEntry = npmByUrl.get(request.url);
		if (npmEntry !== undefined) {
			if (npmEntry.auth !== undefined && auth !== npmEntry.auth) {
				return Effect.succeed(
					HttpClientResponse.fromWeb(
						request,
						new Response("Unauthorized", { status: 401 }),
					),
				);
			}
			return Effect.succeed(
				HttpClientResponse.fromWeb(
					request,
					new Response(npmEntry.packument, {
						status: 200,
						headers: { "content-type": "application/json" },
					}),
				),
			);
		}

		const pypiPage = pypiByUrl.get(request.url);
		if (pypiPage !== undefined) {
			return Effect.succeed(
				HttpClientResponse.fromWeb(
					request,
					new Response(pypiPage, {
						status: 200,
						headers: { "content-type": SIMPLE_JSON },
					}),
				),
			);
		}

		const binary = binaryByUrl.get(request.url);
		if (binary !== undefined) {
			if (binary.auth !== undefined && auth !== binary.auth) {
				return Effect.succeed(
					HttpClientResponse.fromWeb(
						request,
						new Response("Unauthorized", { status: 401 }),
					),
				);
			}
			return Effect.succeed(
				HttpClientResponse.fromWeb(
					request,
					new Response(binary.bytes, {
						status: 200,
						headers: { "content-type": "application/octet-stream" },
					}),
				),
			);
		}

		return Effect.succeed(
			HttpClientResponse.fromWeb(request, new Response("Not Found", { status: 404 })),
		);
	});

	return { client, requests };
};

const makeDefaultHost = () =>
	Host.make({
		toolVersion: "1.0.0",
		default: "npm",
		experimentalPolicy: "deny",
		plugins: [
			["npm", npmPlugin],
			["pypi", pypiPlugin, { aliases: ["py"], experimental: true }],
		],
	});

let tempDir = "";
beforeEach(async () => {
	tempDir = await mkdtemp(join(tmpdir(), "packall-host-plugins-"));
});
afterEach(async () => {
	await rm(tempDir, { recursive: true, force: true });
});

const readPythonLock = (path: string, content: string, reader = new PypiEcosystem()) => {
	const read = Result.getOrThrow(reader.readInputFile(path, content, {}));
	if (!read.lockfile) throw new Error(`Expected a lock from ${path}`);
	return read.lockfile;
};

const pylock = (requires: string) => `
lock-version = "1.0"
created-by = "test"
requires-python = "${requires}"
[[packages]]
name = "pydemo"
version = "1.0.0"
[[packages]]
name = "backport"
version = "1.0.0"
marker = "python_version < '3.12'"
`;

const uvLock = `
version = 1
[[package]]
name = "app"
version = "1.0.0"
source = { editable = "." }
dependencies = [{ name = "pydemo" }, { name = "shared" }]
[package.dev-dependencies]
dev = [{ name = "pytest" }, { name = "tools" }]
[[package]]
name = "tools"
version = "1.0.0"
source = { directory = "tools" }
dependencies = [{ name = "helper" }, { name = "shared" }]
${["pydemo", "pytest", "helper", "shared"]
	.map(
		(name) => `
[[package]]
name = "${name}"
version = "1.0.0"
source = { registry = "https://pypi.org/simple" }
`,
	)
	.join("")}`;

describe("programmatic host with npm and PyPI plugins (no terminal)", () => {
	const npmFixtures: ReadonlyArray<NpmPackageFixture> = [
		{
			registry: NPM_MAIN,
			name: "demo",
			version: "1.0.0",
			bytes: bytesOf("demo-1.0.0-tarball"),
			optionalDependencies: { "opt-win": "1.0.0" },
			peerDependencies: { "peer-lib": "1.0.0" },
		},
		{
			registry: NPM_MAIN,
			name: "opt-win",
			version: "1.0.0",
			bytes: bytesOf("opt-win-1.0.0-tarball"),
			os: ["win32"],
		},
		{
			registry: NPM_MAIN,
			name: "peer-lib",
			version: "1.0.0",
			bytes: bytesOf("peer-lib-1.0.0-tarball"),
		},
		{
			registry: NPM_ACME,
			name: "@acme/kit",
			version: "1.2.0",
			bytes: bytesOf("acme-kit-1.2.0-tarball"),
			auth: "Bearer acme-secret-token",
			tarballUrl: "https://internal-proxy.invalid/@acme/kit/-/kit-1.2.0.tgz",
		},
		{
			registry: NPM_FALLBACK,
			name: "fallback-npm",
			version: "2.0.0",
			bytes: bytesOf("fallback-npm-2.0.0-tarball"),
		},
	];

	const pypiFixtures: ReadonlyArray<PypiPackageFixture> = [
		...["backport", "pytest", "helper", "shared"].map((name) => ({
			index: PYPI_PRIMARY,
			name,
			version: "1.0.0",
			filename: `${name}-1.0.0-py3-none-any.whl`,
			bytes: bytesOf(`${name}-wheel-bytes`),
		})),
		{
			index: PYPI_PRIMARY,
			name: "pydemo",
			version: "1.0.0",
			filename: "pydemo-1.0.0-py3-none-any.whl",
			bytes: bytesOf("pydemo-wheel-bytes"),
		},
		{
			index: PYPI_FALLBACK,
			name: "pyextra",
			version: "2.0.0",
			filename: "pyextra-2.0.0-py3-none-any.whl",
			bytes: bytesOf("pyextra-wheel-bytes"),
		},
	];

	const hostLayers = (npmrcContent: string) => {
		const network = buildMockNetwork(npmFixtures, pypiFixtures);
		const loadedPaths: Array<string | undefined> = [];
		const layer = Layer.mergeAll(
			NodeFileSystem.layer,
			NodePath.layer,
			NodeCrypto.layerDigest,
			layerArchiver,
			Layer.succeed(Npmrc)({
				load: (path) => {
					loadedPaths.push(path);
					return Effect.succeed({
						config: parseNpmrc(npmrcContent, {}),
						sources: [],
						tls: strictTls,
						warnings: [],
					});
				},
			}),
			Layer.succeed(Transport)({
				layerFor: () => Layer.succeed(HttpClient.HttpClient)(network.client),
				canProbeRoot: false,
				readsEveryHeader: true,
				failureVisibility: TransportFailureVisibility.Detailed,
			}),
		);
		return { layer, requests: network.requests, loadedPaths };
	};

	it("passes npmrc paths from each config file and CLI overrides to the npm loader", async () => {
		const host = makeDefaultHost();
		const { layer, loadedPaths } = hostLayers(`registry=${NPM_MAIN}`);
		const repo = join(tempDir, "repo");
		const cwd = join(repo, "app");
		const userConfigDir = join(tempDir, "user");
		const user = join(userConfigDir, "packall");
		const explicit = join(repo, "custom");
		const directories = [cwd, join(repo, ".git"), user, explicit];
		await Promise.all(directories.map((dir) => mkdir(dir, { recursive: true })));
		const config = JSON.stringify({ plugins: { npm: { npmrc: "./registry.npmrc" } } });
		const bundle = async (request: Host.ConfigRequest) => {
			const resolved = await Effect.runPromise(
				host.resolveConfig(request).pipe(Effect.provide(layer)),
			);
			await Effect.runPromise(
				host
					.bundle({
						specs: ["demo@1.0.0"],
						options: resolved.plugins,
						dryRun: true,
					})
					.pipe(Effect.provide(layer)),
			);
		};
		await writeFile(join(user, "packall.config.json"), config);
		await bundle({ cwd, userConfigDir });
		await writeFile(join(repo, "packall.config.json"), config);
		await bundle({ cwd, userConfigDir });
		await writeFile(join(explicit, "config.json"), config);
		await bundle({ cwd, config: "../custom/config.json" });
		await bundle({ cwd, cli: { plugins: { npm: { npmrc: "./registry.npmrc" } } } });
		const absolute = join(tempDir, "absolute.npmrc");
		await bundle({ cwd, cli: { plugins: { npm: { npmrc: absolute } } } });
		expect(loadedPaths).toEqual([
			join(user, "registry.npmrc"),
			join(repo, "registry.npmrc"),
			join(explicit, "registry.npmrc"),
			join(cwd, "registry.npmrc"),
			absolute,
		]);
	});

	it.each(["", "  \t"])("rejects blank npmrc %j in project and CLI settings", async (npmrc) => {
		const host = makeDefaultHost();
		const layer = Layer.merge(NodeFileSystem.layer, NodePath.layer);
		const cli = { plugins: { npm: { npmrc } } };
		await writeFile(join(tempDir, "packall.config.json"), JSON.stringify(cli));
		const error = await Effect.runPromise(
			Effect.flip(host.resolveConfig({ cwd: tempDir, cli })).pipe(Effect.provide(layer)),
		);
		expect(error.code).toBe("validation");
		expect(error.issues).toMatchObject([
			{ source: "project", path: ["plugins", "npm", "npmrc"] },
			{ source: "cli", path: ["plugins", "npm", "npmrc"] },
		]);
	});

	it("bundles npm and PyPI together without a terminal, enforcing default npm and PyPI experimental policy", async () => {
		const host = makeDefaultHost();
		const { layer } = hostLayers(
			`registry=${NPM_MAIN}\n//npm-acme.example/:_authToken=acme-secret-token\n`,
		);

		const npmOnlyOut = join(tempDir, "npm-only");
		const dryEffect = host.bundle({ specs: ["demo@1.0.0"], dryRun: true });
		expectTypeOf(dryEffect).toEqualTypeOf<
			Effect.Effect<
				Host.BundleReport,
				Host.BundleError,
				Transport | Npmrc | FileSystem.FileSystem | Path.Path | Digest.Digest
			>
		>();
		const writeEffect = host.bundle({
			specs: ["demo@1.0.0"],
			layout: Layout.Dir,
			outDir: npmOnlyOut,
			harness: { platforms: platformTargets([{ os: "linux", cpu: "x64" }]) },
			options: { npm: { peer: false } },
		});
		expectTypeOf(writeEffect).toEqualTypeOf<
			Effect.Effect<
				Host.BundleReport,
				Host.BundleError,
				Transport | Npmrc | FileSystem.FileSystem | Path.Path | Digest.Digest | Archiver
			>
		>();
		const npmOnly = await Effect.runPromise(writeEffect.pipe(Effect.provide(layer)));
		expect.soft(npmOnly.files.map((file) => file.path)).toEqual(["demo/-/demo-1.0.0.tgz"]);

		const denied = await Effect.runPromise(
			Effect.flip(
				host.bundle({
					specs: ["demo@1.0.0", "py:pydemo==1.0.0"],
					options: { pypi: { indexes: [PYPI_PRIMARY], python: ["3.12"] } },
					dryRun: true,
				}),
			).pipe(Effect.provide(layer)),
		);
		expect.soft(denied.code).toBe("policy");

		const mixedOut = join(tempDir, "mixed");
		const mixed = await Effect.runPromise(
			host
				.bundle({
					specs: ["@acme/kit@1.2.0", "py:pydemo==1.0.0"],
					layout: Layout.Dir,
					outDir: mixedOut,
					experimental: ["py"],
					options: {
						npm: {
							registries: [`@acme=${NPM_ACME}`, NPM_MAIN],
							rewriteTarballHost: true,
						},
						pypi: {
							indexes: [PYPI_PRIMARY],
							python: ["3.12"],
						},
					},
				})
				.pipe(Effect.provide(layer)),
		);

		expect.soft(mixed.approved).toEqual(["pypi"]);
		expect
			.soft(mixed.files.map((file) => file.path).toSorted())
			.toEqual([
				"npm/@acme/kit/-/kit-1.2.0.tgz",
				"pypi/simple/pydemo/pydemo-1.0.0-py3-none-any.whl",
			]);
		expect
			.soft((await readdir(mixedOut)).toSorted())
			.toEqual(["IMPORT.md", "bundle-manifest.json", "npm", "pypi"]);

		const manifest = JSON.parse(await readFile(join(mixedOut, "bundle-manifest.json"), "utf8"));
		expect.soft(manifest.manifestVersion).toBe(2);
		expect.soft(manifest.options).toMatchObject({
			layout: Layout.Dir,
			platforms: "all",
			optionalDependencies: true,
			python: ["3.12"],
		});
		expect
			.soft(
				manifest.packages.map((entry: { ecosystem: string; name: string }) => [
					entry.ecosystem,
					entry.name,
				]),
			)
			.toEqual([
				["npm", "@acme/kit"],
				["pypi", "pydemo"],
			]);
		expect.soft(JSON.stringify(manifest)).not.toContain("acme-secret-token");
	});

	describe.each([
		{ name: "npm", specs: ["peer-lib@1.0.0", "@acme/kit@1.2.0"] },
		{ name: "PyPI", specs: ["pypi:pydemo==1.0.0"] },
		{ name: "mixed", specs: ["peer-lib@1.0.0", "pypi:pydemo==1.0.0", "store:extra"] },
	])("$name file reports", ({ specs }) => {
		it.each(Layouts)("writes usable import instructions for %s", async (layout) => {
			const host = Host.make({
				toolVersion: "1.0.0",
				default: "npm",
				plugins: [
					["npm", npmPlugin],
					["pypi", pypiPlugin],
					["store", storePlugin],
				],
			});
			const { layer } = hostLayers(
				`registry=${NPM_MAIN}\n//npm-acme.example/:_authToken=acme-secret-token\n`,
			);
			const result = await Effect.runPromise(
				host
					.bundle({
						specs,
						layout,
						outDir: join(tempDir, "out"),
						report: "files",
						options: {
							npm: {
								registries: [`@acme=${NPM_ACME}`, NPM_MAIN],
								rewriteTarballHost: true,
							},
							pypi: { indexes: [PYPI_PRIMARY], python: ["3.12"] },
						},
					})
					.pipe(Effect.provide(layer)),
			);
			expect(result.files).toHaveLength(specs.length);
			expect(result.artifacts).toHaveLength(layout === Layout.PerSpec ? specs.length : 1);
			await checkFileGuides(result, layout, tempDir);
		});
	});

	it("routes scoped npm registries and PyPI index fallbacks through harness and scoped settings", async () => {
		const host = makeDefaultHost();
		const { layer, requests } = hostLayers(`registry=${NPM_MAIN}\n`);

		const blockedFallback = await Effect.runPromise(
			Effect.flip(
				host.bundle({
					specs: ["fallback-npm@2.0.0", "pypi:pyextra==2.0.0"],
					experimental: ["pypi"],
					harness: { registryFallback: false },
					options: {
						npm: { registries: [NPM_MAIN, NPM_FALLBACK] },
						pypi: { indexes: [PYPI_PRIMARY, PYPI_FALLBACK], python: ["3.12"] },
					},
					dryRun: true,
				}),
			).pipe(Effect.provide(layer)),
		);
		expect.soft(blockedFallback.code).toBe("resolution");

		const withFallback = await Effect.runPromise(
			host
				.bundle({
					specs: ["fallback-npm@2.0.0", "pypi:pyextra==2.0.0"],
					experimental: ["pypi"],
					harness: { registryFallback: true },
					options: {
						npm: { registries: [NPM_MAIN, NPM_FALLBACK] },
						pypi: { indexes: [PYPI_PRIMARY, PYPI_FALLBACK], python: ["3.12"] },
					},
					dryRun: true,
				})
				.pipe(Effect.provide(layer)),
		);
		expect
			.soft(withFallback.files.map((file) => file.path).toSorted())
			.toEqual([
				"npm/fallback-npm/-/fallback-npm-2.0.0.tgz",
				"pypi/simple/pyextra/pyextra-2.0.0-py3-none-any.whl",
			]);
		expect.soft(requests.some((request) => request.url.startsWith(NPM_FALLBACK))).toBe(true);
		expect.soft(requests.some((request) => request.url.startsWith(PYPI_FALLBACK))).toBe(true);
	});

	it("runs parsed npm and PyPI lockfiles through the programmatic host", async () => {
		const host = makeDefaultHost();
		const { layer } = hostLayers(`registry=${NPM_MAIN}\n`);

		const npmLockContent = JSON.stringify({
			name: "app",
			version: "1.0.0",
			lockfileVersion: 3,
			packages: {
				"": { name: "app", version: "1.0.0", dependencies: { "peer-lib": "1.0.0" } },
				"node_modules/peer-lib": {
					version: "1.0.0",
					resolved: `${NPM_MAIN}peer-lib/-/peer-lib-1.0.0.tgz`,
					integrity: sha512Sri(bytesOf("peer-lib-1.0.0-tarball")),
				},
			},
		});
		const npmLock = parseLockfile("package-lock.json", npmLockContent);

		const npmLocked = await Effect.runPromise(
			host
				.bundle({
					lockfile: npmLock,
					specs: ["pypi:pydemo==1.0.0"],
					experimental: ["pypi"],
					options: { pypi: { indexes: [PYPI_PRIMARY], python: ["3.12"] } },
					dryRun: true,
				})
				.pipe(Effect.provide(layer)),
		);
		expect
			.soft(npmLocked.files.map((file) => file.path).toSorted())
			.toEqual([
				"npm/peer-lib/-/peer-lib-1.0.0.tgz",
				"pypi/simple/pydemo/pydemo-1.0.0-py3-none-any.whl",
			]);

		const pylockContent =
			'lock-version = "1.0"\ncreated-by = "test"\n\n[[packages]]\nname = "pydemo"\nversion = "1.0.0"\n';
		const pypiRead = Result.getOrThrow(
			new PypiEcosystem().readInputFile("pylock.toml", pylockContent, {}),
		);
		expect(pypiRead.lockfile).toBeDefined();
		if (pypiRead.lockfile === undefined) return;

		const pypiLocked = await Effect.runPromise(
			host
				.bundle({
					ecosystem: "pypi",
					lockfile: pypiRead.lockfile,
					experimental: ["pypi"],
					options: { pypi: { indexes: [PYPI_PRIMARY], python: ["3.12"] } },
					dryRun: true,
				})
				.pipe(Effect.provide(layer)),
		);
		expect
			.soft(pypiLocked.files.map((file) => file.path))
			.toEqual(["simple/pydemo/pydemo-1.0.0-py3-none-any.whl"]);
	});

	const planPythonLock = (
		path: string,
		content: string,
		python?: readonly string[],
		onEvent?: (event: Host.BundleEvent) => void,
	) => {
		const { layer } = hostLayers("");
		return makeDefaultHost()
			.bundle({
				ecosystem: "pypi",
				experimental: ["pypi"],
				lockfile: readPythonLock(path, content),
				options: { pypi: { indexes: [PYPI_PRIMARY], ...(python ? { python } : {}) } },
				...(onEvent
					? { onEvent, replan: () => platformTargets([{ os: "linux", cpu: "x64" }]) }
					: {}),
				dryRun: true,
			})
			.pipe(Effect.provide(layer));
	};

	it.each([{ python: undefined }, { python: ["3.12"] }])(
		"rejects a mismatched requirements SHA-256 with python $python",
		async ({ python }) => {
			const plan = planPythonLock(
				"requirements.txt",
				`pydemo==1.0.0 --hash=sha256:${"0".repeat(64)}`,
				python,
			);
			const error = await Effect.runPromise(Effect.flip(plan));
			expect(error.code).toBe("resolution");
		},
	);

	it("selects the wheel matching the requirements lock SHA-256", async () => {
		const hash = sha256Hex(bytesOf("pydemo-wheel-bytes"));
		const report = await Effect.runPromise(
			planPythonLock("requirements.txt", `pydemo==1.0.0 --hash=sha256:${hash}`),
		);
		expect(report.files.map((file) => file.path)).toEqual([
			"simple/pydemo/pydemo-1.0.0-py3-none-any.whl",
		]);
	});

	it("rejects a requirements tree stripped of its hashes before contacting the index", async () => {
		const read = Result.getOrThrow(
			new PypiEcosystem().readInputFile(
				"requirements.txt",
				`pydemo==1.0.0 --hash=sha256:${"0".repeat(64)}`,
				{},
			),
		);
		if (!read.lockfile) throw new Error("Expected locked requirements");
		const lockfile = { ...read.lockfile, settings: undefined };
		const { layer, requests } = hostLayers("");
		const error = await Effect.runPromise(
			Effect.flip(
				makeDefaultHost().bundle({
					ecosystem: "pypi",
					experimental: ["pypi"],
					lockfile,
					dryRun: true,
				}),
			).pipe(Effect.provide(layer)),
		);
		expect(error.code).toBe("input");
		expect(requests).toEqual([]);
	});

	it.each([
		{ requires: ">=3.12", python: undefined, included: false },
		{ requires: ">=3.11", python: undefined, included: true },
		{ requires: ">=3.12", python: ["3.11"], included: true },
		{ requires: ">=3.11", python: ["3.12"], included: false },
		{ requires: ">=4", python: undefined, included: true },
		{ requires: ">=4", python: [], included: true },
		{ requires: ">=4", python: ["3.12"], included: false },
	])(
		"evaluates pylock root markers with requires-python $requires and python $python through replan",
		async ({ requires, python, included }) => {
			const events: Host.BundleEvent[] = [];
			const report = await Effect.runPromise(
				planPythonLock("pylock.toml", pylock(requires), python, (event) =>
					events.push(event),
				),
			);
			const demo = "simple/pydemo/pydemo-1.0.0-py3-none-any.whl";
			const backport = "simple/backport/backport-1.0.0-py3-none-any.whl";
			expect(report.files.map((file) => file.path).toSorted()).toEqual(
				included ? [backport, demo] : [demo],
			);
			const warnings =
				requires === ">=4" && !python?.length
					? [
							{
								kind: "warning",
								registration: "pypi",
								message:
									"requires-python >=4 admits none of Python 3.8–3.15, so the run resolves for all of them. Pass --python to name the interpreters.",
							},
						]
					: [];
			expect.soft(events.filter((event) => event.kind === "warning")).toEqual(warnings);
			expect.soft(report.warnings).toEqual(warnings);
		},
	);

	it("selects uv production roots through local projects without mutating the original lock", async () => {
		const lock = readPythonLock("uv.lock", uvLock);
		const narrowed = readPythonLock("uv.lock", uvLock, new PypiEcosystem({ dev: false }));
		const { layer, requests } = hostLayers("");
		const plan = async (lockfile: typeof lock, prod?: boolean) => {
			const report = await Effect.runPromise(
				makeDefaultHost()
					.bundle({
						ecosystem: "py",
						experimental: ["pypi"],
						lockfile,
						options: { pypi: { indexes: [PYPI_PRIMARY] } },
						...(prod === undefined ? {} : { harness: { prod } }),
						dryRun: true,
					})
					.pipe(Effect.provide(layer)),
			);
			return report.files.map((file) => file.path.split("/")[1]).toSorted();
		};
		const runtime = ["pydemo", "shared"];
		const all = ["helper", "pydemo", "pytest", "shared"];
		expect.soft(await plan(lock, true)).toEqual(runtime);
		expect.soft(requests.map(({ url }) => url).join(" ")).not.toMatch(/pytest|helper/);
		expect.soft(await plan(lock, false)).toEqual(all);
		expect.soft(await plan(lock)).toEqual(all);
		expect.soft(await plan(narrowed, true)).toEqual(runtime);
		expect.soft(await plan(narrowed)).toEqual(runtime);
	});

	it("rejects a uv production run missing reader metadata before asking the index", async () => {
		const lockfile = { ...readPythonLock("uv.lock", uvLock), settings: undefined };
		const { layer, requests } = hostLayers("");
		const error = await Effect.runPromise(
			Effect.flip(
				makeDefaultHost().bundle({
					ecosystem: "pypi",
					experimental: ["pypi"],
					lockfile,
					harness: { prod: true },
					dryRun: true,
				}),
			).pipe(Effect.provide(layer)),
		);
		expect(error.code).toBe("input");
		expect(requests).toEqual([]);
	});

	it("supports per-plugin overrides built from reusable settings presets", async () => {
		const strictNpm = Plugin.make({
			id: "corp-npm",
			version: "1.0.0",
			description: "Corporate npm defaults with peer dependencies off",
			harness: npmPlugin.metadata.harness,
			settings: {
				...npmSettings,
				peer: npmSettings.peer.pipe(Setting.withDefault(false)),
				optional: npmSettings.optional.pipe(Setting.withDefault(false)),
				registries: npmSettings.registries.pipe(Setting.withDefault([NPM_MAIN])),
			},
			rules: (inputs) => npmPlugin.rules(inputs),
			registry: (inputs) => npmPlugin.registry(inputs),
		});

		const corpPypi = Plugin.make({
			id: "corp-pypi",
			version: "1.0.0",
			description: "Corporate PyPI index pinned to Python 3.12",
			harness: pypiPlugin.metadata.harness,
			settings: {
				...pypiSettings,
				indexes: pypiSettings.indexes.pipe(Setting.withDefault([PYPI_PRIMARY])),
				python: pypiSettings.python.pipe(Setting.withDefault(["3.12"])),
			},
			rules: (inputs) => pypiPlugin.rules(inputs),
			registry: (inputs) => pypiPlugin.registry(inputs),
		});

		const host = Host.make({
			toolVersion: "1.0.0",
			default: "npm",
			experimentalPolicy: "deny",
			plugins: [
				["npm", npmPlugin],
				["pypi", pypiPlugin, { aliases: ["py"], experimental: true }],
			],
			overrides: [
				["npm", strictNpm],
				["pypi", corpPypi],
			],
		});

		expect.soft(host.registrations[0].plugin.metadata.id).toBe("corp-npm");
		expect.soft(host.registrations[1].plugin.metadata.id).toBe("corp-pypi");
		expect.soft(host.registrations[1].aliases).toEqual(["py"]);
		expect.soft(host.registrations[1].experimental).toBe(true);
		const optional = strictNpm.metadata.options.find((option) => option.name === "optional");
		const indexes = corpPypi.metadata.options.find((option) => option.name === "indexes");
		const python = corpPypi.metadata.options.find((option) => option.name === "python");
		expect.soft(optional?.default).toBe(false);
		expect.soft(indexes?.default).toEqual([PYPI_PRIMARY]);
		expect.soft(python?.default).toEqual(["3.12"]);
		for (const field of [optional, indexes, python])
			expect.soft(field?.description).not.toMatch(/\bdefault\b/i);

		const { layer } = hostLayers("");
		const report = await Effect.runPromise(
			host
				.bundle({
					specs: ["demo@1.0.0", "py:pydemo==1.0.0"],
					experimental: ["py"],
					dryRun: true,
				})
				.pipe(Effect.provide(layer)),
		);
		expect
			.soft(report.files.map((file) => file.path).toSorted())
			.toEqual([
				"npm/demo/-/demo-1.0.0.tgz",
				"pypi/simple/pydemo/pydemo-1.0.0-py3-none-any.whl",
			]);
	});

	it("keeps scoped transport resources alive across replan and downloads and releases them on exit", async () => {
		const host = makeDefaultHost();
		const network = buildMockNetwork(npmFixtures, pypiFixtures);
		const lifecycle: Array<string> = [];
		const released = new Set<number>();
		let nextId = 0;
		let activeClients = 0;

		const scopedTransport = Layer.succeed(Transport)({
			layerFor: () =>
				Layer.effect(HttpClient.HttpClient)(
					Effect.suspend(() => {
						const id = ++nextId;
						return Effect.acquireRelease(
							Effect.sync(() => {
								activeClients += 1;
								lifecycle.push(`acquire:${id}`);
								return HttpClient.make((request) => {
									if (released.has(id)) {
										return Effect.die(
											new Error(`Transport ${id} used after release`),
										);
									}
									return network.client.execute(request);
								});
							}),
							() =>
								Effect.sync(() => {
									released.add(id);
									lifecycle.push(`release:${id}`);
									activeClients -= 1;
								}),
						);
					}),
				),
			canProbeRoot: false,
			readsEveryHeader: true,
			failureVisibility: TransportFailureVisibility.Detailed,
		});

		const layers = Layer.mergeAll(
			NodeFileSystem.layer,
			NodePath.layer,
			NodeCrypto.layerDigest,
			layerArchiver,
			Layer.succeed(Npmrc)({
				load: () =>
					Effect.succeed({
						config: parseNpmrc(`registry=${NPM_MAIN}\n`, {}),
						sources: [],
						tls: strictTls,
						warnings: [],
					}),
			}),
			scopedTransport,
		);

		const outDir = join(tempDir, "lifetime");
		const report = await Effect.runPromise(
			host
				.bundle({
					specs: ["demo@1.0.0", "pypi:pydemo==1.0.0"],
					layout: Layout.Dir,
					outDir,
					experimental: ["pypi"],
					options: {
						npm: { peer: false },
						pypi: { indexes: [PYPI_PRIMARY], python: ["3.12"] },
					},
					replan: () => platformTargets([{ os: "linux", cpu: "x64" }]),
				})
				.pipe(Effect.provide(layers)),
		);

		expect
			.soft(report.files.map((file) => file.path).toSorted())
			.toEqual([
				"npm/demo/-/demo-1.0.0.tgz",
				"pypi/simple/pydemo/pydemo-1.0.0-py3-none-any.whl",
			]);
		expect.soft(activeClients).toBe(0);
		expect.soft(lifecycle.filter((entry) => entry.startsWith("acquire:"))).toHaveLength(2);
		expect.soft(lifecycle.filter((entry) => entry.startsWith("release:"))).toHaveLength(2);
		// Every acquisition finishes before any release (resources outlive replan + downloads).
		expect.soft(lifecycle.slice(0, 2)).toEqual(["acquire:1", "acquire:2"]);
	});

	it("surfaces unreadable cafile warnings from layerNpmrc through Host.bundle events and report", async () => {
		const host = makeDefaultHost();
		const network = buildMockNetwork(npmFixtures, pypiFixtures);
		const missingCa = join(tempDir, "missing-ca.pem");
		const npmrcPath = join(tempDir, ".npmrc");
		await writeFile(npmrcPath, `registry=${NPM_MAIN}\ncafile=${missingCa}\n`, "utf8");

		const seenTls: Array<{
			readonly rejectUnauthorized: boolean;
			readonly ca: readonly string[];
		}> = [];
		const layers = Layer.mergeAll(
			NodeFileSystem.layer,
			NodePath.layer,
			NodeCrypto.layerDigest,
			layerArchiver,
			layerNpmrc,
			Layer.succeed(Transport)({
				layerFor: ({ tls }) => {
					seenTls.push(tls);
					return Layer.succeed(HttpClient.HttpClient)(network.client);
				},
				canProbeRoot: false,
				readsEveryHeader: true,
				failureVisibility: TransportFailureVisibility.Detailed,
			}),
		);

		const events: Array<Host.BundleEvent> = [];
		const report = await Effect.runPromise(
			host
				.bundle({
					specs: ["demo@1.0.0"],
					options: { npm: { registries: [NPM_MAIN], npmrc: npmrcPath, peer: false } },
					replan: () => platformTargets([{ os: "linux", cpu: "x64" }]),
					onEvent: (event) => events.push(event),
					dryRun: true,
				})
				.pipe(Effect.provide(layers)),
		);

		const expectedMessage = `cafile ${missingCa} could not be read — continuing with this machine's trust store`;
		const warningEvents = events.filter((event) => event.kind === "warning");

		expect.soft(seenTls).toEqual([{ rejectUnauthorized: true, ca: [] }]);
		expect
			.soft(warningEvents)
			.toEqual([{ kind: "warning", registration: "npm", message: expectedMessage }]);
		expect
			.soft(report.warnings)
			.toEqual([{ kind: "warning", registration: "npm", message: expectedMessage }]);
	});

	it("redacts sensitive loader warnings and still emits trust warnings before a request failure", async () => {
		const host = makeDefaultHost();
		const network = buildMockNetwork(npmFixtures, pypiFixtures);
		const trustWarning =
			"cafile /etc/missing-ca.pem could not be read — continuing with this machine's trust store";
		const secretWarning = "https://user:super-secret@npm-main.example/ca.pem failed";
		let loads = 0;

		const layers = Layer.mergeAll(
			NodeFileSystem.layer,
			NodePath.layer,
			NodeCrypto.layerDigest,
			layerArchiver,
			Layer.succeed(Npmrc)({
				load: () => {
					loads += 1;
					return Effect.succeed({
						config: parseNpmrc(`registry=${NPM_MAIN}\n`, {}),
						sources: [],
						tls: strictTls,
						warnings: [trustWarning, secretWarning],
					});
				},
			}),
			Layer.succeed(Transport)({
				layerFor: () => Layer.succeed(HttpClient.HttpClient)(network.client),
				canProbeRoot: false,
				readsEveryHeader: true,
				failureVisibility: TransportFailureVisibility.Detailed,
			}),
		);

		const replanEvents: Array<Host.BundleEvent> = [];
		const replanReport = await Effect.runPromise(
			host
				.bundle({
					specs: ["demo@1.0.0"],
					options: { npm: { peer: false } },
					replan: () => platformTargets([{ os: "linux", cpu: "x64" }]),
					onEvent: (event) => replanEvents.push(event),
					dryRun: true,
				})
				.pipe(Effect.provide(layers)),
		);

		const expectedWarnings = [
			{ kind: "warning", registration: "npm", message: trustWarning },
			{ kind: "warning", registration: "npm", message: "<redacted>" },
		];
		expect.soft(loads).toBe(1);
		expect
			.soft(replanEvents.filter((event) => event.kind === "warning"))
			.toEqual(expectedWarnings);
		expect.soft(replanReport.warnings).toEqual(expectedWarnings);
		expect.soft(JSON.stringify({ replanEvents, replanReport })).not.toContain("super-secret");

		const failureEvents: Array<Host.BundleEvent> = [];
		const error = await Effect.runPromise(
			Effect.flip(
				host.bundle({
					specs: ["missing-pkg@1.0.0"],
					onEvent: (event) => failureEvents.push(event),
					dryRun: true,
				}),
			).pipe(Effect.provide(layers)),
		);

		expect.soft(error.code).toBe("resolution");
		expect
			.soft(failureEvents.filter((event) => event.kind === "warning"))
			.toEqual(expectedWarnings);
		expect.soft(failureEvents.at(-1)).toEqual({ kind: "error", error });
	});
});
