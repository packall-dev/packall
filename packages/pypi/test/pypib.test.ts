import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

import { NodeCrypto, NodePath, NodeServices } from "@effect/platform-node";
import { Command } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Tar from "effect/encoding/Tar";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { BundleManifest } from "@packall/core";
import { TransportFailureVisibility } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Tty } from "@packall/host/cli";
import { Transport } from "@packall/plugin";
import { pypibCommand } from "../src/command/pypib.js";
import { DEFAULT_INDEX } from "../src/registry.js";
import type { Project } from "./fake-index.js";
import { makeFakeIndex } from "./fake-index.js";
import { recorded, servable, standingIn, withoutSdists, withoutWheels } from "./fixtures.js";

const WHEEL = "requests-2.32.3-py3-none-any.whl";

/** The files of numpy 2.2.6 a test serves: a macOS wheel for each of 3.10 to 3.13, and the sdist. */
const NUMPY_FILES = [
	"numpy-2.2.6-cp310-cp310-macosx_10_9_x86_64.whl",
	"numpy-2.2.6-cp311-cp311-macosx_10_9_x86_64.whl",
	"numpy-2.2.6-cp312-cp312-macosx_10_13_x86_64.whl",
	"numpy-2.2.6-cp313-cp313-macosx_10_13_x86_64.whl",
	"numpy-2.2.6.tar.gz",
];
const NUMPY_WHEELS = NUMPY_FILES.filter((filename) => filename.endsWith(".whl"));
const numpyFor = (version: string) => `numpy==2.2.6; python_version == '${version}'`;
const SDIST = "requests-2.32.3.tar.gz";

/** requests' four dependencies, each at the one version recorded, served by its one wheel. */
const DEPENDENCIES = [
	["certifi", "2026.10.23", "certifi-2026.10.23-py3-none-any.whl"],
	["charset-normalizer", "3.5.2", "charset_normalizer-3.5.2-py3-none-any.whl"],
	["idna", "3.20", "idna-3.20-py3-none-any.whl"],
	["urllib3", "2.8.0", "urllib3-2.8.0-py3-none-any.whl"],
] as const;

const nodePath = Effect.runSync(
	Effect.provide(
		Effect.gen(function* () {
			return yield* Path.Path;
		}),
		NodePath.layer,
	),
);

let dir = "";
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "packall-pypib-"));
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

/** Runs `pypib` against an index at pypi.org's URL that holds the recorded projects, `requests` as given. */
const pypib = async (
	argv: ReadonlyArray<string>,
	requests: Project = recorded("requests"),
	others: ReadonlyArray<string> = [...DEPENDENCIES.map(([name]) => name), "pysocks"],
) => {
	const index = makeFakeIndex([requests, ...others.map(servable)], { indexUrl: DEFAULT_INDEX });
	const lines: Array<string> = [];
	const capturing: Console.Console = Object.assign(Object.create(globalThis.console), {
		log: (...parts: ReadonlyArray<unknown>) => void lines.push(parts.join(" ")),
		error: (...parts: ReadonlyArray<unknown>) => void lines.push(parts.join(" ")),
	});

	await Command.runWith(pypibCommand, { version: "test" })(argv).pipe(
		Effect.ignore,
		Effect.provideService(Console.Console, capturing),
		Effect.provide(
			Layer.mergeAll(
				NodeServices.layer,
				NodeCrypto.layerDigest,
				layerArchiver,
				Layer.succeed(Tty)({
					isInteractive: false,
					canPrompt: false,
					platform: process.platform,
					columns: 80,
					write: (text) => void lines.push(text),
					writeOut: (text) => void lines.push(text),
					exit: () => {},
					cwd: dir,
					path: nodePath,
				}),
				Layer.succeed(Transport)({
					layerFor: () => Layer.succeed(HttpClient.HttpClient)(index.client),
					canProbeRoot: true,
					readsEveryHeader: true,
					failureVisibility: TransportFailureVisibility.Detailed,
				}),
			),
		),
		Effect.runPromise,
	);

	return { printed: lines.join("\n"), log: index.log };
};

/** The interpreter the offline install runs, and whether it has pip. */
const PYTHON = process.platform === "win32" ? "python" : "python3";
const hasPip = spawnSync(PYTHON, ["-m", "pip", "--version"], { encoding: "utf8" }).status === 0;
// No other test installs a bundle with pip, so CI fails without it.
const skipPip = !hasPip && !process.env.CI;
if (skipPip) console.warn(`Skipping the pip install test: ${PYTHON} has no pip`);

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const readArchive = async (path: string) => {
	let manifest: BundleManifest | undefined;
	const entries = await Effect.runPromise(
		Stream.make(new Uint8Array(gunzipSync(await readFile(path)))).pipe(
			Stream.pipeThroughChannel(Tar.decode()),
			Stream.mapEffect(({ header, body }) =>
				Effect.gen(function* () {
					if (header.path === "bundle-manifest.json") {
						const chunks = yield* Stream.runCollect(body);
						manifest = JSON.parse(Buffer.concat(chunks).toString("utf8"));
					} else yield* Stream.runDrain(body);
					return header.path;
				}),
			),
			Stream.runCollect,
		),
	);
	if (manifest === undefined) throw new Error("Missing bundle-manifest.json");
	return { entries, manifest };
};

const checkNumpyArchive = async (
	out: string,
	spec: string,
	python: readonly string[],
	unrestricted = false,
) => {
	const { entries, manifest } = await readArchive(join(out, "numpy==2.2.6.tgz"));
	const wheels = NUMPY_WHEELS.filter((file) =>
		python.some((version) => file.includes(`-cp${version.replace(".", "")}-`)),
	);
	expect(entries.filter((path) => path.endsWith(".whl")).toSorted()).toEqual(
		wheels.map((file) => `simple/numpy/${file}`),
	);
	expect(manifest.packages[0]?.files.map((file) => file.filename).toSorted()).toEqual(wheels);
	expect(manifest.requested).toEqual([spec]);
	expect.soft(manifest.roots).toEqual([
		{
			spec,
			versions: ["2.2.6"],
			packageCount: 1,
			...(unrestricted ? {} : { environments: python.map((version) => `Python ${version}`) }),
		},
	]);
	expect.soft(manifest.options["python"]).toEqual(python);
};

/** The URL a page lists for one of its files. */
const urlOf = (page: string, filename: string): string => {
	const { files }: { readonly files: ReadonlyArray<{ filename: string; url: string }> } =
		JSON.parse(page);
	const file = files.find((entry) => entry.filename === filename);
	if (file === undefined) throw new Error(`${filename} is not on the page`);
	return file.url;
};

describe("pypib", () => {
	// The first run loads the command, and beside every other package's tests
	// that alone can outlast the default timeout.
	it("requests==2.32.3 --layout flat writes each wheel of requests and its dependencies under the name the index served it as, checked against its sha256, and no sdist", async () => {
		const out = join(dir, "out");
		const { printed } = await pypib(["requests==2.32.3", "--layout", "flat", "--out", out]);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));
		const requests = recorded("requests").files;
		const written = [
			...DEPENDENCIES.map(([name, version, filename]) => ({
				name,
				version,
				filename,
				bytes: recorded(name).files.get(filename),
				reasons: ["requires:requests==2.32.3"],
			})),
			{
				name: "requests",
				version: "2.32.3",
				filename: WHEEL,
				bytes: requests.get(WHEEL),
				reasons: ["root:requests==2.32.3"],
			},
		].toSorted((a, b) => (a.name === b.name ? 0 : a.name < b.name ? -1 : 1));

		expect.soft(printed).not.toContain("could not be verified");
		expect
			.soft((await readdir(out)).toSorted())
			.toEqual(
				[
					"IMPORT.md",
					"bundle-manifest.json",
					...written.map((file) => file.filename),
				].toSorted(),
			);
		expect
			.soft(await Promise.all(written.map((file) => readFile(join(out, file.filename)))))
			.toEqual(written.map((file) => Buffer.from(file.bytes ?? [])));
		expect.soft(manifest.registries).toEqual({ pypi: { url: DEFAULT_INDEX } });
		expect.soft(manifest.requested).toEqual(["requests==2.32.3"]);
		expect
			.soft(
				manifest.packages.find((entry: { name: string }) => entry.name === "requests")
					.files,
			)
			.toEqual([expect.objectContaining({ filename: WHEEL, tags: ["py3-none-any"] })]);
		expect.soft(printed).not.toContain("sdist");
		expect
			.soft(
				manifest.packages.flatMap(
					(entry: {
						name: string;
						version: string;
						reasons: ReadonlyArray<string>;
						files: ReadonlyArray<{ path: string; hashes: unknown }>;
					}) =>
						entry.files.map((file) => [
							entry.name,
							entry.version,
							file.path,
							file.hashes,
							entry.reasons,
						]),
				),
			)
			.toEqual(
				written.map((file) => [
					file.name,
					file.version,
					file.filename,
					{ sha256: sha256(file.bytes ?? new Uint8Array()) },
					file.reasons,
				]),
			);
	}, 30_000);

	it("requests==2.32.3 --layout dir writes a simple/ index whose every link reaches a file it wrote, carrying the file's sha256", async () => {
		const out = join(dir, "out");
		await pypib(["requests==2.32.3", "--layout", "dir", "--out", out]);
		const projects = ["certifi", "charset-normalizer", "idna", "requests", "urllib3"];
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));
		const pages = await Promise.all(
			projects.map(async (project) => ({
				project,
				page: await readFile(join(out, "simple", project, "index.html"), "utf8"),
			})),
		);
		const links = pages.flatMap(({ project, page }) =>
			[...page.matchAll(/href="([^"#]*)#sha256=([0-9a-f]{64})"/g)].map((match) => ({
				path: `simple/${project}/${decodeURIComponent(match[1] ?? "")}`,
				digest: match[2],
			})),
		);

		expect
			.soft((await readdir(out)).toSorted())
			.toEqual(["IMPORT.md", "bundle-manifest.json", "simple"]);
		expect
			.soft((await readdir(join(out, "simple"))).toSorted())
			.toEqual(["index.html", ...projects].toSorted());
		expect
			.soft(
				[
					...(await readFile(join(out, "simple", "index.html"), "utf8")).matchAll(
						/href="([^"]*)"/g,
					),
				].map((match) => match[1]),
			)
			.toEqual(projects.map((project) => `${project}/`));
		expect
			.soft(links.map((link) => link.path).toSorted())
			.toEqual(
				manifest.packages
					.flatMap((entry: { files: ReadonlyArray<{ path: string }> }) =>
						entry.files.map((file) => file.path),
					)
					.toSorted(),
			);
		expect
			.soft(
				await Promise.all(
					links.map(async (link) => sha256(await readFile(join(out, link.path)))),
				),
			)
			.toEqual(links.map((link) => link.digest));
		expect
			.soft(await readFile(join(out, "IMPORT.md"), "utf8"))
			.toContain(
				"PIP_CONFIG_FILE=/dev/null pip install --isolated --index-url file:///<absolute-path>/bundle/simple/ <package>",
			);
	}, 30_000);

	// pip itself reads the index: from a file URL, and from nothing else.
	it.skipIf(skipPip)(
		"writes a simple/ index pip installs requests==2.32.3 and its dependencies from, offline",
		async () => {
			const out = join(dir, "out");
			const target = join(dir, "site");
			await pypib(["requests==2.32.3", "--layout", "dir", "--out", out]);
			const installed = spawnSync(
				PYTHON,
				[
					"-m",
					"pip",
					"install",
					"--isolated",
					"--no-input",
					"--disable-pip-version-check",
					"--no-cache-dir",
					"--only-binary",
					":all:",
					"--index-url",
					`${pathToFileURL(join(out, "simple")).href}/`,
					"--target",
					target,
					"requests==2.32.3",
				],
				{
					encoding: "utf8",
					timeout: 120_000,
					// No configuration file either, so no index this machine is
					// configured with can serve a file the bundle should.
					env: {
						...process.env,
						PIP_CONFIG_FILE: process.platform === "win32" ? "nul" : "/dev/null",
					},
				},
			);

			expect.soft(installed.status, installed.stderr).toBe(0);
			expect
				.soft((await readdir(target)).filter((name) => !name.includes(".")).toSorted())
				.toEqual(
					expect.arrayContaining([
						"certifi",
						"charset_normalizer",
						"idna",
						"requests",
						"urllib3",
					]),
				);
		},
		150_000,
	);

	it("names a per-spec archive for the spec as PyPI prints it, holding the simple/ index", async () => {
		const out = join(dir, "out");
		await pypib(["requests==2.32.3", "--out", out]);
		const { entries } = await readArchive(join(out, "requests==2.32.3.tgz"));

		expect.soft(await readdir(out)).toEqual(["requests==2.32.3.tgz"]);
		expect
			.soft(entries)
			.toEqual(
				expect.arrayContaining([
					"simple/index.html",
					"simple/requests/index.html",
					`simple/requests/${WHEEL}`,
					`simple/idna/${DEPENDENCIES[2][2]}`,
				]),
			);
	}, 30_000);

	it.each([
		["3.12", "3.13"],
		["3.13", "3.12"],
	])(
		"records both interpreters and wheels in one per-spec archive with %s first",
		async (first, second) => {
			const out = join(dir, "out");
			await pypib(
				[numpyFor(first), numpyFor(second), "--python", "3.11,3.12,3.13", "--out", out],
				standingIn(recorded("numpy"), NUMPY_FILES),
				[],
			);

			expect(await readdir(out)).toEqual(["numpy==2.2.6.tgz"]);
			await checkNumpyArchive(out, numpyFor(first), ["3.13", "3.12"]);
		},
	);

	it("reads each version's dependencies from its wheel's sidecar, and follows none an extra asks for", async () => {
		const { log } = await pypib(["requests==2.32.3", "--dry-run"]);
		const files = recorded("requests").page;

		expect
			.soft(log.toSorted())
			.toEqual(
				[
					DEFAULT_INDEX,
					`${DEFAULT_INDEX}requests/`,
					`${urlOf(files, WHEEL)}.metadata`,
					...DEPENDENCIES.flatMap(([name, , filename]) => [
						`${DEFAULT_INDEX}${name}/`,
						`${urlOf(recorded(name).page, filename)}.metadata`,
					]),
				].toSorted(),
			);
	});

	it("bundles a version whose sdist cannot say what it depends on alone, and says so", async () => {
		const { printed, log } = await pypib(
			["requests==2.32.3", "--dry-run"],
			withoutWheels(recorded("requests")),
		);

		expect
			.soft(printed.replaceAll(/\s+/g, " "))
			.toContain(
				"The dependencies of requests==2.32.3 could not be read, so none of them were bundled " +
					"(requests-2.32.3.tar.gz: its PKG-INFO is Metadata-Version 2.1, whose dependencies a " +
					"build may change).",
			);
		expect.soft(printed).toContain("1 package would be bundled");
		expect.soft(log).toContain(urlOf(recorded("requests").page, SDIST));
	});

	it("prints the package as PyPI writes it, and the command that reproduces the run", async () => {
		const { printed } = await pypib(["requests==2.32.3", "--layout", "flat", "--dry-run"]);
		const lines = printed.split("\n").map((line) => line.trim());

		expect.soft(lines).toContain("requests → 2.32.3  (5 packages in closure)");
		expect.soft(lines).toContain("pypib requests==2.32.3 --layout flat");
		expect
			.soft(lines)
			.toContain(
				"packall --experimental pypi --ecosystem pypi requests==2.32.3 --layout flat",
			);
	});

	it("reads two spellings of one project as one spec, under its normalized name", async () => {
		const { printed } = await pypib(["Requests==2.32.3", "requests==2.32.3", "--dry-run"]);
		const lines = printed.split("\n").map((line) => line.trim());

		expect.soft(printed).toContain("5 packages would be bundled");
		expect.soft(lines).toContain("pypib requests==2.32.3");
	});

	it.each([
		["requests", "requests"],
		["requests>=2.31,<3", '"requests>=2.31,<3"'],
		["requests~=2.32.0", "requests~=2.32.0"],
		["requests>=2.31", '"requests>=2.31"'],
		["requests<3", '"requests<3"'],
		["requests==2.*", '"requests==2.*"'],
	])("bundles what %s selects, and prints it to run again", async (spec, written) => {
		const { printed } = await pypib([spec, "--dry-run"]);
		const lines = printed.split("\n").map((line) => line.trim());

		expect.soft(printed).toContain("requests → 2.32.3  (5 packages in closure)");
		expect.soft(lines).toContain(`pypib ${written}`);
	});

	it("bundles what an extra asks for, and prints the extra to run again", async () => {
		const out = join(dir, "out");
		const { printed } = await pypib([
			"requests[socks]==2.32.3",
			"--layout",
			"flat",
			"--out",
			out,
		]);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));
		const dryRun = await pypib(["requests[socks]==2.32.3", "--dry-run"]);

		expect.soft(printed).toContain("./out/PySocks-1.7.1-py3-none-any.whl");
		expect.soft(dryRun.printed).toContain("requests → 2.32.3  (6 packages in closure)");
		expect.soft(dryRun.printed).toContain('pypib "requests[socks]==2.32.3"');
		expect.soft(manifest.roots).toMatchObject([{ spec: "requests[socks]==2.32.3" }]);
		expect
			.soft(
				manifest.packages.find(
					(entry: { readonly name: string }) => entry.name === "pysocks",
				),
			)
			.toMatchObject({ version: "1.7.1", reasons: ["requires:requests==2.32.3"] });
	});

	it("leaves out what an extra asks for when the spec names none", async () => {
		const { printed, log } = await pypib(["requests==2.32.3", "--dry-run"]);

		expect.soft(printed).toContain("requests → 2.32.3  (5 packages in closure)");
		expect.soft(log.some((request) => request.includes("pysocks"))).toBe(false);
	});

	it("fails when what an extra asks for cannot be resolved", async () => {
		const { printed } = await pypib(
			["requests[socks]==2.32.3", "--dry-run"],
			recorded("requests"),
			DEPENDENCIES.map(([name]) => name),
		);

		expect.soft(printed).toContain("pysocks");
		expect.soft(printed).not.toContain("Dry run");
		expect.soft(printed).not.toContain("could not be resolved and was skipped");
	});

	it("resolves for every interpreter without --python, says so, and leaves out each one the recorded dependencies do not install on", async () => {
		const { printed } = await pypib(["requests==2.32.3", "--dry-run"]);

		expect
			.soft(printed)
			.toContain(
				"  python: 3.8–3.15, less those a spec's compiled wheels do not serve (--python names them)",
			);
		// The recorded urllib3 needs Python 3.10, and the recorded idna 3.9.
		expect
			.soft(printed)
			.toContain(
				'warning: requests==2.32.3 is not bundled for Python 3.9: No published version of urllib3 satisfies "<3,>=1.21.1" for Python 3.9.',
			);
		expect
			.soft(printed)
			.toContain(
				'warning: requests==2.32.3 is not bundled for Python 3.8: No published version of idna satisfies "<4,>=2.5" for Python 3.8.',
			);
		expect.soft(printed).toContain("requests → 2.32.3  (5 packages in closure)");
	});

	it("resolves for the interpreters --python names, says so, and repeats the flag in the command to run again", async () => {
		const { printed } = await pypib([
			"requests==2.32.3",
			"--python",
			"3.12,cp311",
			"--dry-run",
		]);

		expect.soft(printed).toContain("  python: 3.12, cp311");
		expect.soft(printed).not.toContain("warning:");
		expect.soft(printed).toContain("requests → 2.32.3  (5 packages in closure)");
		expect.soft(printed).toContain('pypib requests==2.32.3 --python "3.12,cp311"');
	});

	it("records the interpreters in the manifest", async () => {
		const out = join(dir, "out");
		await pypib(["requests==2.32.3", "--python", "3.12", "--layout", "flat", "--out", out]);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));

		expect(manifest.options).toMatchObject({ python: ["3.12"] });
	});

	it("keeps, without --python, only the interpreters a spec's compiled wheels serve, and records them and the default as their source", async () => {
		const out = join(dir, "out");
		const { printed } = await pypib(
			["numpy==2.2.6", "--layout", "flat", "--out", out],
			standingIn(recorded("numpy"), NUMPY_FILES),
			[],
		);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));

		expect.soft(printed).not.toContain("warning:");
		expect.soft(manifest.options).toMatchObject({
			python: ["3.13", "3.12", "3.11", "3.10"],
			pythonFrom: "default",
		});
		expect.soft(manifest.roots).toEqual([
			{
				spec: "numpy==2.2.6",
				versions: ["2.2.6"],
				packageCount: 1,
				environments: ["Python 3.13", "Python 3.12", "Python 3.11", "Python 3.10"],
			},
		]);
		expect
			.soft((await readdir(out)).toSorted())
			.toEqual([...NUMPY_WHEELS, "IMPORT.md", "bundle-manifest.json"].toSorted());
	});

	it("does not name the interpreters it kept in the command to run again", async () => {
		const { printed } = await pypib(
			["numpy==2.2.6", "--dry-run"],
			standingIn(recorded("numpy"), NUMPY_FILES),
			[],
		);

		expect.soft(printed).toContain("numpy → 2.2.6  (1 package in closure)");
		expect.soft(printed).toMatch(/^\s*pypib numpy==2\.2\.6$/m);
	});

	it.each([
		[[], true],
		[["--quiet"], false],
	])(
		"says which interpreters it left out for a spec, and how to keep one, unless %j",
		async (flags, said) => {
			const { printed } = await pypib(
				["numpy==2.2.6", "--dry-run", ...flags],
				standingIn(recorded("numpy"), NUMPY_FILES),
				[],
			);

			expect(
				printed.includes(
					"numpy==2.2.6 is not bundled for Python 3.15, Python 3.14 (numpy==2.2.6 publishes compiled wheels, and none for Python 3.15); name the interpreters with --python to keep one, or the platforms with --platform to settle a marker on the platform.",
				),
			).toBe(said);
		},
	);

	it("narrows nothing under --python all, which names every interpreter", async () => {
		const { printed } = await pypib(
			["numpy==2.2.6", "--python", "all", "--dry-run"],
			standingIn(recorded("numpy"), NUMPY_FILES),
			[],
		);

		expect.soft(printed).toContain("  python: 3.15, 3.14, 3.13, 3.12, 3.11, 3.10, 3.9, 3.8");
		expect.soft(printed).not.toContain("is not bundled for");
		expect.soft(printed).toContain("pypib numpy==2.2.6 --python all");
	});

	it("records --python as the source of the interpreters it names", async () => {
		const out = join(dir, "out");
		await pypib(["requests==2.32.3", "--python", "3.12", "--layout", "flat", "--out", out]);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));

		expect.soft(manifest.options).toMatchObject({ python: ["3.12"], pythonFrom: "--python" });
		expect.soft(manifest.roots[0].environments).toEqual(["Python 3.12"]);
	});

	it("keeps every interpreter, and says why, when a spec's compiled wheels serve none of them", async () => {
		const { printed } = await pypib(
			["numpy==2.2.6", "--platform", "linux-riscv64", "--dry-run"],
			standingIn(recorded("numpy"), NUMPY_FILES),
			[],
		);

		expect
			.soft(printed)
			.toContain(
				"warning: numpy==2.2.6 is bundled for every environment it was resolved in, though none suits every package it needs: numpy==2.2.6 publishes compiled wheels, and none for Python 3.15 on linux-riscv64;",
			);
		expect.soft(printed).toContain("numpy → 2.2.6  (1 package in closure)");
	});

	it("refuses a --python value that names no interpreter before asking the index", async () => {
		const { printed, log } = await pypib(["requests==2.32.3", "--python", "3.12,py39"]);

		expect.soft(printed).toContain("Unrecognised --python value(s): py39");
		expect.soft(log).toEqual([]);
	});

	it("explains the 50-series per-range limit when --python exceeds it", async () => {
		const { printed, log } = await pypib(["requests==2.32.3", "--python", "3.0-3.50"]);

		expect.soft(printed).toContain("Unrecognised --python value(s): 3.0-3.50");
		expect.soft(printed).toContain("up to 50 series");
		expect.soft(log).toEqual([]);
	});

	it("keeps a portable marker in the command to run again", async () => {
		const spec = "requests==2.32.3; python_version >= '3.10'";
		const { printed } = await pypib([spec, "--dry-run"]);
		expect(printed).toContain('pypib "' + spec + '"');
	});

	it("resolves a marked spec but withholds a command containing double quotes", async () => {
		const { printed } = await pypib([
			'requests==2.32.3; python_version >= "3.10"',
			"--dry-run",
		]);

		expect.soft(printed).not.toContain("is not bundled");
		expect.soft(printed).toContain("requests → 2.32.3  (5 packages in closure)");
		expect.soft(printed).toContain("without --dry-run");
		expect.soft(printed).not.toMatch(/^    (pypib|packall) /m);
	});

	it("refuses a spec whose marker holds on none of the interpreters", async () => {
		const { printed } = await pypib([
			'requests==2.32.3; python_version < "3.8"',
			"--python",
			"3.12",
			"--dry-run",
		]);

		expect(printed).toContain(
			"it applies in none of the environments the run resolves for: Python 3.12",
		);
	});

	it("keeps only the wheels that install on --python and --platform", async () => {
		const { printed } = await pypib(
			[
				"numpy==2.2.6",
				"--python",
				"3.12",
				"--platform",
				"linux-x64-musl",
				"--dry-run",
				"--json",
			],
			withoutSdists(recorded("numpy")),
			[],
		);
		const summary = JSON.parse(printed.slice(printed.indexOf("{")));

		expect(summary.packages).toMatchObject([
			{
				name: "numpy",
				version: "2.2.6",
				tarball: expect.stringMatching(
					/\/numpy-2\.2\.6-cp312-cp312-musllinux_1_2_x86_64\.whl$/,
				),
			},
		]);
	});

	it("keeps only the wheels a wheel platform tag in --platform installs", async () => {
		const { printed } = await pypib(
			[
				"numpy==2.2.6",
				"--python",
				"cp312",
				"--platform",
				"manylinux_2_28_x86_64",
				"--dry-run",
				"--json",
			],
			withoutSdists(recorded("numpy")),
			[],
		);
		const summary = JSON.parse(printed.slice(printed.indexOf("{")));

		expect(summary.packages).toMatchObject([
			{
				name: "numpy",
				tarball: expect.stringMatching(
					/\/numpy-2\.2\.6-cp312-cp312-manylinux_2_17_x86_64\.manylinux2014_x86_64\.whl$/,
				),
			},
		]);
	});

	it("takes a wheel platform tag as --platform, and repeats it in the command to run again", async () => {
		const { printed } = await pypib(
			[
				"numpy==2.2.6",
				"--python",
				"3.12",
				"--platform",
				"manylinux_2_28_x86_64",
				"--dry-run",
			],
			recorded("numpy"),
			[],
		);

		expect.soft(printed).toContain("numpy → 2.2.6");
		expect
			.soft(printed)
			.toContain("pypib numpy==2.2.6 --platform manylinux_2_28_x86_64 --python 3.12");
	});

	it("fails naming the platform when no file of a version installs there", async () => {
		const { printed } = await pypib(
			["numpy==2.2.6", "--python", "3.12", "--platform", "linux-riscv64"],
			withoutSdists(recorded("numpy")),
			[],
		);

		expect(printed).toContain(
			'No published version of numpy satisfies "==2.2.6" for Python 3.12 on linux-riscv64.',
		);
	});

	it("refuses a --platform value that is neither a platform nor a wheel tag, naming both forms", async () => {
		const { printed, log } = await pypib(["requests==2.32.3", "--platform", "manylinux"]);

		expect.soft(printed).toContain("Unrecognised --platform value(s): manylinux");
		expect.soft(printed).toContain("Or a PyPI platform tag: manylinux_2_28_x86_64");
		expect.soft(log).toEqual([]);
	});
});

const PINS = [["requests", "2.32.3"], ...DEPENDENCIES.map(([name, version]) => [name, version])];

const pylock = (pins: ReadonlyArray<ReadonlyArray<string>>): string =>
	`lock-version = "1.0"\ncreated-by = "test"\n` +
	pins
		.map(([name, version]) => `\n[[packages]]\nname = "${name}"\nversion = "${version}"\n`)
		.join("");

const registryPackage = ([name, version]: ReadonlyArray<string>, dependencies = ""): string =>
	`\n[[package]]\nname = "${name}"\nversion = "${version}"\nsource = { registry = "https://pypi.org/simple" }\n${dependencies}`;

/**
 * A uv workspace whose member at `packages/app` depends on requests and on the
 * member `shared`. The member `other` depends on six, which no test serves.
 */
const UV_LOCK =
	`version = 1\n\n[manifest]\nmembers = ["app", "other", "shared"]\n` +
	`\n[[package]]\nname = "app"\nversion = "0.1.0"\nsource = { editable = "packages/app" }\ndependencies = [{ name = "requests" }, { name = "shared" }]\n` +
	`\n[[package]]\nname = "shared"\nversion = "0.1.0"\nsource = { editable = "packages/shared" }\n` +
	`\n[[package]]\nname = "other"\nversion = "0.1.0"\nsource = { editable = "packages/other" }\ndependencies = [{ name = "six" }]\n` +
	registryPackage(["six", "1.17.0"]) +
	registryPackage(
		["requests", "2.32.3"],
		`dependencies = [${DEPENDENCIES.map(([name]) => `{ name = "${name}" }`).join(", ")}]\n`,
	) +
	DEPENDENCIES.map((pin) => registryPackage(pin)).join("");

/**
 * A pylock.toml with an entry of requests 2.32.3 on each of two systems, the
 * Windows one depending on idna and the Linux one on certifi. `marked` gives
 * each helper its entry's marker too.
 */
const requestsPerOs = (first: string, second: string, marked: boolean): string => {
	const helperOf: Record<string, string> = { win32: "idna", linux: "certifi" };
	const entry = (os: string) => {
		const helper = helperOf[os];
		const version = DEPENDENCIES.find(([name]) => name === helper)?.[1];
		return (
			`\n[[packages]]\nname = "requests"\nversion = "2.32.3"\nmarker = "sys_platform == '${os}'"\ndependencies = [{ name = "${helper}" }]\n` +
			`\n[[packages]]\nname = "${helper}"\nversion = "${version}"\n` +
			(marked ? `marker = "sys_platform == '${os}'"\n` : "")
		);
	};
	return `lock-version = "1.0"\n${entry(first)}${entry(second)}`;
};
const PYPROJECT = `[project]\nname = "app"\nversion = "0.1.0"\ndependencies = ["requests>=2"]\n`;
/** A workspace root's pyproject.toml, which names no dependency of its own. */
const WORKSPACE_ROOT = `[project]\nname = "root"\nversion = "0.1.0"\n\n[tool.uv.workspace]\nmembers = ["packages/*"]\n`;

const bundled = (printed: string): ReadonlyArray<string> =>
	JSON.parse(printed.slice(printed.indexOf("{")))
		.packages.map(
			(entry: { name: string; version: string }) => `${entry.name}==${entry.version}`,
		)
		.toSorted();

const PINNED = PINS.map(([name, version]) => `${name}==${version}`).toSorted();

describe("pypib --file with a lock", () => {
	/** Writes `content` at `relative` under the test's directory, and returns its path. */
	const write = async (relative: string, content: string): Promise<string> => {
		const path = join(dir, relative);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, content);
		return path;
	};

	it("bundles the versions a pylock.toml pins, asking each project's page and no metadata", async () => {
		const file = await write("pylock.toml", pylock(PINS));
		const { printed, log } = await pypib(["--file", file, "--dry-run", "--json"]);

		expect.soft(bundled(printed)).toEqual(PINNED);
		expect
			.soft(log.toSorted())
			.toEqual(
				[DEFAULT_INDEX, ...PINS.map(([name]) => `${DEFAULT_INDEX}${name}/`)].toSorted(),
			);
	});

	it("keeps only a lock's wheels that install on --python and --platform", async () => {
		const file = await write("pylock.toml", pylock([["numpy", "2.2.6"]]));
		const { printed } = await pypib(
			[
				"--file",
				file,
				"--python",
				"3.12",
				"--platform",
				"linux-x64-musl",
				"--dry-run",
				"--json",
			],
			withoutSdists(recorded("numpy")),
			[],
		);

		expect(JSON.parse(printed.slice(printed.indexOf("{"))).packages).toMatchObject([
			{
				name: "numpy",
				tarball: expect.stringMatching(
					/\/numpy-2\.2\.6-cp312-cp312-musllinux_1_2_x86_64\.whl$/,
				),
			},
		]);
	});

	it("finds the uv.lock above a workspace member's pyproject.toml, and bundles that member's dependencies", async () => {
		await write("uv.lock", UV_LOCK);
		// `shared` takes its workspace source from the root's pyproject.toml, which
		// this one does not see; the lock pins it from disk.
		const file = await write(
			"packages/app/pyproject.toml",
			PYPROJECT.replace(`["requests>=2"]`, `["requests>=2", "shared"]`),
		);
		const { printed } = await pypib(["--file", file, "--dry-run", "--json"]);

		expect(bundled(printed)).toEqual(PINNED);
	});

	it("refuses a --lockfile that is not a lock, without offering --lockfile off", async () => {
		const other = await write("other/pyproject.toml", PYPROJECT);
		const file = await write("pyproject.toml", WORKSPACE_ROOT);
		const { printed } = await pypib(["--file", file, "--lockfile", other, "--dry-run"]);

		expect.soft(printed).toContain("Point --lockfile at a pylock.toml or uv.lock.");
		expect.soft(printed).not.toContain("--lockfile off");
	});

	it.each([
		[
			[],
			"is read only through a lockfile, and none sits beside it or above it.\n  Looked for: pylock.toml, uv.lock\n",
		],
		[
			["--lockfile", "off"],
			"is read only through a lockfile, and --lockfile off was given.\n  Lockfiles it reads: pylock.toml, uv.lock\n",
		],
	])(
		"refuses a pyproject.toml with no dependencies of its own that no lock pins, with %j",
		async (flags, message) => {
			const file = await write("pyproject.toml", WORKSPACE_ROOT);
			const { printed, log } = await pypib(["--file", file, ...flags, "--dry-run"]);

			expect.soft(printed).toContain(message);
			expect.soft(log).toEqual([]);
		},
	);

	it("refuses to choose between a pylock.toml and a uv.lock beside a pyproject.toml", async () => {
		await write("pylock.toml", pylock(PINS));
		await write("uv.lock", UV_LOCK);
		const file = await write("pyproject.toml", PYPROJECT);
		const { printed } = await pypib(["--file", file, "--dry-run"]);

		expect(printed).toContain("Name one with --lockfile pylock|uv, or pass --lockfile off.\n");
	});

	it("names a dependency the pyproject.toml declares and the lock does not pin", async () => {
		await write("pylock.toml", pylock(PINS));
		const file = await write(
			"pyproject.toml",
			PYPROJECT.replace(`["requests>=2"]`, `["requests>=2", "rich"]`),
		);
		const { printed } = await pypib(["--file", file, "--dry-run"]);

		expect.soft(printed).toContain("declares 1 dependency it does not pin");
		expect.soft(printed).toContain("Write it again with test, which wrote it.");
		expect.soft(printed).toContain("--lockfile off");
	});

	it("names a dependency the pyproject.toml declares that the lock pins only for another member", async () => {
		await write("uv.lock", UV_LOCK);
		const file = await write(
			"packages/app/pyproject.toml",
			PYPROJECT.replace(`["requests>=2"]`, `["requests>=2", "six"]`),
		);
		const { printed } = await pypib(["--file", file, "--dry-run"]);

		expect(printed).toContain("declares 1 dependency it does not pin:\n    six\n");
	});

	it("names a dependency the pyproject.toml declares that the lock pins only where the run does not reach", async () => {
		await write(
			"pylock.toml",
			pylock(PINS) +
				`\n[[packages]]\nname = "ruff"\nversion = "0.15.0"\nmarker = "sys_platform == 'win32'"\n`,
		);
		const file = await write(
			"pyproject.toml",
			PYPROJECT.replace(`["requests>=2"]`, `["requests>=2", "ruff"]`),
		);
		const { printed } = await pypib(["--file", file, "--platform", "linux-x64", "--dry-run"]);

		expect(printed).toContain("declares 1 dependency it does not pin:\n    ruff\n");
	});

	it("names a dependency the pyproject.toml declares that a uv.lock pins only where the run does not reach", async () => {
		await write(
			"uv.lock",
			UV_LOCK.replace(
				'dependencies = [{ name = "requests" }, { name = "shared" }]',
				`dependencies = [{ name = "requests" }, { name = "shared" }, { name = "ruff", marker = "sys_platform == 'win32'" }]`,
			) + registryPackage(["ruff", "0.15.0"]),
		);
		const file = await write(
			"packages/app/pyproject.toml",
			PYPROJECT.replace(`["requests>=2"]`, `["requests>=2", "ruff"]`),
		);
		const { printed } = await pypib(["--file", file, "--platform", "linux-x64", "--dry-run"]);

		expect(printed).toContain("declares 1 dependency it does not pin:\n    ruff\n");
	});

	it.each([
		["win32", "linux", ["linux-x64"], true, 2],
		["linux", "win32", ["linux-x64"], true, 2],
		["win32", "linux", ["linux-x64", "win32-x64"], true, 3],
		["linux", "win32", ["linux-x64", "win32-x64"], true, 3],
		["win32", "linux", ["linux-x64"], false, 2],
		["linux", "win32", ["linux-x64"], false, 2],
	])(
		"gives a per-spec artifact the dependencies of every entry of one version, %s's first, on %j, helpers marked: %s",
		async (first, second, platforms, marked, closureSize) => {
			const file = await write("pylock.toml", requestsPerOs(first, second, marked));
			const { printed } = await pypib([
				"--file",
				file,
				...platforms.flatMap((platform) => ["--platform", platform]),
				"--layout",
				"per-spec",
				"--dry-run",
				"--json",
			]);
			const { roots } = JSON.parse(printed.slice(printed.indexOf("{")));

			expect(
				roots.find((root: { name: string }) => root.name === "requests")?.closureSize,
			).toBe(closureSize);
		},
	);

	it.each([
		["win32", "linux", ["linux-x64"], ["certifi"]],
		["linux", "win32", ["linux-x64"], ["certifi"]],
		["win32", "linux", ["linux-x64", "win32-x64"], ["certifi", "idna"]],
		["linux", "win32", ["linux-x64", "win32-x64"], ["certifi", "idna"]],
	])(
		"records requests as requiring only the unmarked helpers of its entries that install, %s's first, on %j",
		async (first, second, platforms, required) => {
			const file = await write("pylock.toml", requestsPerOs(first, second, false));
			const out = join(dir, `out-${first}-${platforms.length}`);
			await pypib([
				"--file",
				file,
				...platforms.flatMap((platform) => ["--platform", platform]),
				"--layout",
				"flat",
				"--out",
				out,
			]);
			const { packages } = JSON.parse(
				await readFile(join(out, "bundle-manifest.json"), "utf8"),
			);

			expect(
				packages
					.flatMap((entry: { name: string; reasons: ReadonlyArray<string> }) =>
						entry.reasons.includes("requires:requests==2.32.3") ? entry.name : [],
					)
					.toSorted(),
			).toEqual(required);
		},
	);
	it("names a workspace member the pyproject.toml declares that the uv.lock reaches only where the run does not", async () => {
		await write(
			"uv.lock",
			UV_LOCK.replace(
				'dependencies = [{ name = "requests" }, { name = "shared" }]',
				`dependencies = [{ name = "requests" }, { name = "shared", marker = "sys_platform == 'win32'" }]`,
			),
		);
		const file = await write(
			"packages/app/pyproject.toml",
			PYPROJECT.replace(`["requests>=2"]`, `["requests>=2", "shared"]`),
		);
		const { printed } = await pypib(["--file", file, "--platform", "linux-x64", "--dry-run"]);

		expect(printed).toContain("declares 1 dependency it does not pin:\n    shared\n");
	});
	it("does not offer --lockfile off for a lock passed by itself", async () => {
		const file = await write(
			"uv.lock",
			UV_LOCK.replace(
				'dependencies = [{ name = "six" }]',
				'dependencies = [{ name = "gone" }]',
			),
		);
		const { printed } = await pypib(["--file", file, "--dry-run"]);

		expect.soft(printed).toContain("other → gone");
		expect.soft(printed).not.toContain("--lockfile off");
	});

	it.each([
		["the lock's", PYPROJECT, ">=3.12"],
		[
			"the pyproject.toml's over the lock's",
			PYPROJECT.replace("dependencies", 'requires-python = ">=3.11"\ndependencies'),
			">=3.11",
		],
	])("narrows the default interpreters to %s requires-python", async (_, pyproject, from) => {
		await write("pylock.toml", `requires-python = ">=3.12"\n${pylock(PINS)}`);
		const file = await write("pyproject.toml", pyproject);
		const { printed } = await pypib(["--file", file, "--dry-run"]);

		expect(printed).toContain(`from requires-python ${from},`);
	});

	it("says what is wrong with a lock above a pyproject.toml read only through it", async () => {
		await write("uv.lock", "version = 1\npackage = [\n");
		const file = await write("packages/app/pyproject.toml", WORKSPACE_ROOT);
		const { printed } = await pypib(["--file", file, "--dry-run"]);

		expect.soft(printed).toContain("not valid TOML");
		expect.soft(printed).not.toContain("does not cover");
	});
});

/** The sha256 the recorded page of `name` gives `filename`. */
const recordedSha256 = async (name: string, filename: string): Promise<string> => {
	const page = await readFile(
		new URL(`__fixtures__/${name}/index.json`, import.meta.url),
		"utf8",
	);
	const {
		files,
	}: { readonly files: ReadonlyArray<{ filename: string; hashes: { sha256: string } }> } =
		JSON.parse(page);
	const file = files.find((entry) => entry.filename === filename);
	if (file === undefined) throw new Error(`${filename} is not on ${name}'s page`);
	return file.hashes.sha256;
};

/** What a `--json` run bundles, by file name. */
const bundledFiles = (printed: string): ReadonlyArray<string> =>
	JSON.parse(printed.slice(printed.indexOf("{")))
		.packages.map((entry: { tarball: string }) =>
			entry.tarball.slice(entry.tarball.lastIndexOf("/") + 1),
		)
		.toSorted();

describe("pypib --file with a manifest", () => {
	const write = async (relative: string, content: string): Promise<string> => {
		const path = join(dir, relative);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, content);
		return path;
	};

	it.each([
		["requirements.txt", "-r base/requests.in\n"],
		["pyproject.toml", PYPROJECT.replace(`["requests>=2"]`, `["requests==2.32.3"]`)],
	])("resolves the ranges of a %s no lock pins", async (name, content) => {
		await write("base/requests.in", "requests==2.32.3  # pinned, with no hash\n");
		const file = await write(name, content);
		const { printed } = await pypib(["--file", file, "--dry-run", "--json"]);

		expect(bundled(printed)).toEqual(PINNED);
	});

	it("names a file -r includes that is missing", async () => {
		const file = await write("requirements.txt", "-r missing.txt\nrequests\n");
		const { printed, log } = await pypib(["--file", file, "--dry-run"]);

		expect.soft(printed).toContain("missing.txt: file does not exist");
		expect.soft(log).toEqual([]);
	});

	it("fails naming a hash-pinned version none of whose files matches its hashes", async () => {
		const file = await write(
			"requirements.txt",
			`requests==2.32.3 --hash=sha256:${"0".repeat(64)}\n`,
		);
		const { printed } = await pypib(["--file", file, "--dry-run"]);

		expect(printed).toContain(
			"No file of requests==2.32.3 can be bundled: no hash the index publishes for its files matches one the input file pins",
		);
	});

	it("warns that a constraint a platform decides is not applied without --platform", async () => {
		await write("constraints.txt", "urllib3<2.8; sys_platform == 'win32'\n");
		const file = await write("requirements.txt", "-c constraints.txt\nrequests==2.32.3\n");
		const { printed } = await pypib(["--file", file, "--dry-run"]);

		expect(printed).toContain(
			"warning: constraint urllib3<2.8; sys_platform == 'win32' applies only where --platform names the platforms its marker decides — not applied",
		);
	});

	it("narrows a requirement to its constraints", async () => {
		await write("constraints.txt", "urllib3<2.8\n");
		const file = await write("requirements.txt", "-c constraints.txt\nrequests==2.32.3\n");
		const { printed } = await pypib(["--file", file, "--dry-run"]);

		expect(printed).toContain('urllib3 satisfies "<3,>=1.21.1,<2.8"');
	});

	it("bundles what requirements pinned with == and --hash pin, keeping only the files they list", async () => {
		const lines = await Promise.all(
			[["requests", "2.32.3", WHEEL], ...DEPENDENCIES].map(
				async ([name, version, filename]) =>
					`${name}==${version} --hash=sha256:${await recordedSha256(name, filename)}`,
			),
		);
		const file = await write("requirements.txt", `${lines.join("\n")}\n`);
		const { printed, log } = await pypib(["--file", file, "--dry-run", "--json"]);

		expect
			.soft(bundledFiles(printed))
			.toEqual([WHEEL, ...DEPENDENCIES.map(([, , filename]) => filename)].toSorted());
		expect.soft(log.filter((url) => url.endsWith(".metadata"))).toEqual([]);
	});

	it.each([
		["ranges", "requests\n"],
		["hash pins", `requests==2.32.3 --hash=sha256:${"a".repeat(64)}\n`],
	])("refuses --lockfile naming a lock for a requirements file of %s", async (_, content) => {
		const file = await write("requirements.txt", content);
		const { printed, log } = await pypib(["--file", file, "--lockfile", "uv", "--dry-run"]);

		expect.soft(printed).toContain("--lockfile uv pins a pyproject.toml, and no lockfile pins");
		expect.soft(log).toEqual([]);
	});

	it("keeps the lockfile advice without repeating an expandable argument", async () => {
		const file = await write("requirements.txt", "requests\n");
		const { printed } = await pypib(["--file", file, "--lockfile", "./$FAKE lock"]);
		expect(printed).toContain("Pass the lockfile itself with --file");
		expect(printed).not.toContain("$FAKE");
	});

	it("skips a requirement whose marker holds for none of the interpreters, and says so", async () => {
		const file = await write(
			"requirements.txt",
			"requests==2.32.3\nbackport; python_version < '3.10'\n",
		);
		const argv = ["--file", file, "--python", "3.12", "--dry-run"];
		const text = await pypib(argv);
		const json = await pypib([...argv, "--json"]);

		expect
			.soft(text.printed)
			.toContain(
				"note: backport; python_version < '3.10' applies in none of the environments the run resolves for — skipped",
			);
		expect.soft(json.printed).not.toContain("note:");
		expect.soft(JSON.parse(json.printed).skippedSpecs).toEqual([
			{
				ecosystem: "pypi",
				raw: "backport; python_version < '3.10'",
				reason: "no-environment",
			},
		]);
		expect.soft(bundled(json.printed)).toEqual(PINNED);
	});

	it("keeps a hash-pinned lock's hashes beside a pyproject.toml's requires-python", async () => {
		const lines = await Promise.all(
			[["requests", "2.32.3", WHEEL], ...DEPENDENCIES].map(
				async ([name, version, filename]) =>
					`${name}==${version} --hash=sha256:${await recordedSha256(name, filename)}`,
			),
		);
		const lock = await write("pins.txt", `${lines.join("\n")}\n`);
		const file = await write(
			"pyproject.toml",
			PYPROJECT.replace("dependencies", 'requires-python = ">=3.11"\ndependencies'),
		);
		const { printed } = await pypib([
			"--file",
			file,
			"--lockfile",
			lock,
			"--dry-run",
			"--json",
		]);

		expect(bundledFiles(printed)).toEqual(
			[WHEEL, ...DEPENDENCIES.map(([, , filename]) => filename)].toSorted(),
		);
	});

	it("says when requires-python admits none of the default interpreters", async () => {
		const file = await write(
			"pyproject.toml",
			PYPROJECT.replace("dependencies", 'requires-python = ">=4"\ndependencies'),
		);
		const { printed } = await pypib(["--file", file, "--dry-run"]);

		expect(printed).toContain(
			"warning: requires-python >=4 admits none of Python 3.8–3.15, so the run resolves for all of them. Pass --python to name the interpreters.",
		);
	});

	it("resolves a requirements file, not the lock beside it", async () => {
		await write("pylock.toml", pylock(PINS));
		const file = await write("requirements.txt", "idna==3.20\n");
		const { printed } = await pypib(["--file", file, "--dry-run", "--json"]);

		expect(bundled(printed)).toEqual(["idna==3.20"]);
	});

	it("narrows the default interpreters to a pyproject.toml's requires-python, says so, and records it", async () => {
		const out = join(dir, "out");
		const file = await write(
			"pyproject.toml",
			PYPROJECT.replace("dependencies", 'requires-python = ">=3.11"\ndependencies'),
		);
		const { printed } = await pypib(["--file", file, "--layout", "flat", "--out", out]);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));

		expect.soft(printed).toContain("python: 3.11–3.15 from requires-python >=3.11,");
		expect.soft(manifest.options.pythonFrom).toBe("requires-python");
		expect
			.soft(manifest.options.python.toSorted())
			.toEqual(["3.11", "3.12", "3.13", "3.14", "3.15"]);
	});
});

const oneLine = (printed: string) => printed.replaceAll(/\s+/g, " ");
const summaryOf = (printed: string) => JSON.parse(printed.slice(printed.indexOf("{")));

/** What every `pypib` run says once, as PyPI is experimental. */
const NOTICE =
	"PyPI support is experimental. Check that the bundle installs offline before you rely on it.";

/** A summary's warnings but the notice, which it must hold once. */
const ownWarnings = (summary: { readonly warnings: ReadonlyArray<string> }) => {
	expect.soft(summary.warnings.filter((warning) => warning === NOTICE)).toHaveLength(1);
	return summary.warnings.filter((warning) => warning !== NOTICE);
};

describe("pypib diagnostics from registry metadata", () => {
	const argv = ["demo==1.0", "--python", "3.12"];
	const urls =
		"https://a.test/file\nhttps://FAKE_USER:FAKE_SECRET@files.test/a?FAKE_QUERY#FAKE_FRAGMENT " +
		"https://FAKE_NAME:FAKE_\u001bPASSWORD\t@b.test/path?token=FAKE_\u009bKEY";
	const redacted =
		"https://a.test/file \ufffdhttps://<redacted>@files.test/a?<redacted>#<redacted> " +
		"https://<redacted>@b.test/path?<redacted>";

	it("keeps HTML API versions on one line and redacts URLs in text and JSON", async () => {
		const project = {
			name: "demo",
			page: `<meta name="pypi:repository-version" content="2.0\u001b[2J\r\n ${urls}">`,
			files: new Map(),
		};
		const message = `Simple API 2.0\ufffd[2J \ufffd \ufffd ${redacted}, and only 1.x is read`;
		const { printed } = await pypib(argv, project, []);
		const json = await pypib([...argv, "--json"], project, []);

		expect(printed).toContain(message);
		expect(printed + json.printed).not.toContain("FAKE_");
		expect(summaryOf(json.printed)).toMatchObject({
			ok: false,
			error: {
				code: "registry_response_invalid",
				message: expect.stringContaining(message),
				context: { url: `${DEFAULT_INDEX}demo/` },
			},
		});
	});

	const checksumRun = async (algorithm: string, sidecar = false) => {
		const filename = "demo-1.0-py3-none-any.whl";
		const hashes = { [algorithm]: `abc\u007f\u2029 ${urls}` };
		const file = {
			filename,
			url: `https://files.test/${filename}`,
			hashes: sidecar ? {} : hashes,
			"core-metadata": sidecar ? hashes : true,
		};
		const project = {
			page: JSON.stringify({
				meta: { "api-version": "1.1" },
				name: "demo",
				files: [file],
			}),
			files: new Map([
				[filename, new TextEncoder().encode("wheel")],
				[`${filename}.metadata`, new TextEncoder().encode("Metadata-Version: 2.1\n")],
			]),
		};
		const { printed } = await pypib([...argv, "--out", join(dir, "text")], project, []);
		const json = await pypib([...argv, "--json", "--out", join(dir, "json")], project, []);
		return { printed, json: json.printed, hashes };
	};

	it.each(["wheel", "sidecar"])(
		"redacts URLs in %s mismatch errors in text and JSON",
		async (source) => {
			const { printed, json } = await checksumRun("sha256", source === "sidecar");
			const message = `expected: sha256-abc\ufffd \ufffd ${redacted}`;
			expect(printed).toContain(message);
			expect(printed + json).not.toContain("FAKE_");
			expect(summaryOf(json)).toMatchObject({
				ok: false,
				error: {
					code: "integrity_mismatch",
					message: expect.stringContaining(message),
					context: {
						name: "demo",
						version: "1.0",
						...(source === "sidecar"
							? { filename: "demo-1.0-py3-none-any.whl.metadata" }
							: {}),
					},
				},
			});
		},
	);

	it.each([true, false])(
		"lists one package with two of three wheels unverified when verify=%s",
		async (verify) => {
			const wheel = new TextEncoder().encode("wheel");
			const metadata = new TextEncoder().encode("Metadata-Version: 2.1\n");
			const files = new Map<string, Uint8Array<ArrayBuffer>>();
			const published = [{}, { md5: "abc" }, { md5: "abc", sha256: sha256(wheel) }];
			const wheels = published.map((hashes, index) => {
				const filename = `demo-1.0-${index + 1}-py3-none-any.whl`;
				files.set(filename, wheel);
				files.set(`${filename}.metadata`, metadata);
				return {
					filename,
					url: `https://files.test/${filename}`,
					hashes,
					"core-metadata": true,
				};
			});
			const page = JSON.stringify({
				meta: { "api-version": "1.1" },
				name: "demo",
				files: wheels,
			});
			const { printed } = await pypib(
				[
					...argv,
					"--layout",
					"flat",
					"--out",
					dir,
					"--json",
					...(verify ? [] : ["--no-verify"]),
				],
				{ page, files },
				[],
			);
			const summary = summaryOf(printed);

			expect.soft(summary.unverified).toEqual(["demo==1.0 (2/3)"]);
			expect.soft(ownWarnings(summary)).toHaveLength(verify ? 2 : 0);
			expect(
				summary.packages[0].files.map((file: { hashes: unknown }) => file.hashes),
			).toEqual(published);
		},
	);

	it("redacts unsupported hash warnings but keeps published hashes in JSON file entries", async () => {
		const { printed, json, hashes } = await checksumRun("md5\u009b");
		const message = `no supported algorithm in "md5\ufffd-abc\ufffd \ufffd ${redacted}"`;
		const summary = summaryOf(json);
		expect(printed).toContain(message);
		const published = summary.packages[0].files[0].hashes;
		const diagnostics = JSON.stringify(summary, (_, value: unknown) =>
			value === published ? undefined : value,
		);
		expect(printed + diagnostics).not.toContain("FAKE_");
		expect(summary.ok).toBe(true);
		expect(summary.warnings).toContainEqual(expect.stringContaining(message));
		expect(published).toEqual(hashes);
	});
});

describe("pypib diagnostics from index filenames", () => {
	const safe = "demo-1.0-1é-py3-none-any.whl";
	const argv = ["demo==1.0", "--python", "3.12"];

	it("skips a wheel with terminal escapes and reports the remaining sidecar's integrity failure", async () => {
		const filenames = ["demo-1.0-py3-none-any\u001b[2J\u001b[H.whl", safe];
		const metadata = new TextEncoder().encode("Metadata-Version: 2.3\n");
		const files = filenames.map((filename) => ({
			filename,
			url: `https://files.test/${encodeURIComponent(filename)}`,
			"core-metadata": { sha256: "0".repeat(64) },
		}));
		const project = {
			page: JSON.stringify({ meta: { "api-version": "1.0" }, name: "demo", files }),
			files: new Map(
				filenames.map((filename) => [`${filename}.metadata`, metadata] as const),
			),
		};
		const { printed, log } = await pypib([...argv, "--dry-run"], project, []);

		expect.soft(printed).not.toContain("\u001b");
		expect.soft(printed).toContain(`Integrity check failed for ${safe}.metadata of demo@1.0`);
		expect.soft(printed).toContain(sha256(metadata));
		expect
			.soft(log.filter((url) => url.endsWith(".metadata")))
			.toEqual([`https://files.test/${encodeURIComponent(safe)}.metadata`]);

		const json = await pypib([...argv, "--dry-run", "--json"], project, []);
		expect(summaryOf(json.printed)).toMatchObject({
			ok: false,
			error: { code: "integrity_mismatch", context: { filename: `${safe}.metadata` } },
		});
	});

	it("omits percent-decoded controls from HTML index warnings and keeps the readable filename", async () => {
		const filenames = [
			"demo-1.0-1\u009b2J-py3-none-any.whl",
			safe,
			"demo-1.0-py3-none-any.whl",
		];
		const out = join(dir, "out");
		const files = new Map<string, Uint8Array<ArrayBuffer>>();
		for (const name of filenames) {
			files.set(name, new TextEncoder().encode(name));
			files.set(`${name}.metadata`, new Uint8Array());
		}
		const project = {
			name: "demo",
			page: filenames
				.map(
					(name) =>
						`<a href="${encodeURIComponent(name)}" data-core-metadata="true"></a>`,
				)
				.join(""),
			files,
		};
		const { printed } = await pypib([...argv, "--layout", "flat", "--out", out], project, []);

		expect.soft(printed).not.toContain("\u009b");
		expect.soft(printed).toContain("warning: The dependencies of demo==1.0 could not be read");
		expect.soft(printed).toContain(`${safe}: its core metadata names no Metadata-Version`);
		expect.soft(printed).toContain(`warning: ${safe} of demo==1.0 could not be verified`);
		expect(await readFile(join(out, safe), "utf8")).toBe(safe);
	});
});

describe("pypib and sdists", () => {
	const NUMPY_SDIST = "numpy-2.2.6.tar.gz";
	const NUMPY_312 = "numpy-2.2.6-cp312-cp312-macosx_10_13_x86_64.whl";
	const numpy = () => standingIn(recorded("numpy"), NUMPY_FILES);
	const SDIST_FOR_314 =
		"numpy==2.2.6 has no wheel for Python 3.14, so its sdist numpy-2.2.6.tar.gz is bundled, and pip builds it to install it. " +
		"What the build needs, which packall does not bundle for it, could not be read: its pyproject.toml could not be read: it is not a readable .tar.gz.";

	it("bundles a version's sdist only for the interpreters none of its wheels serves, and warns naming them", async () => {
		const out = join(dir, "out");
		const { printed } = await pypib(
			["numpy==2.2.6", "--python", "3.12,3.14", "--layout", "flat", "--out", out],
			numpy(),
			[],
		);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));

		expect
			.soft((await readdir(out)).toSorted())
			.toEqual([NUMPY_312, NUMPY_SDIST, "IMPORT.md", "bundle-manifest.json"].toSorted());
		expect.soft(oneLine(printed)).toContain(`warning: ${SDIST_FOR_314}`);
		expect.soft(manifest.options).toMatchObject({ python: ["3.14", "3.12"], sdist: true });
	});

	it("lists the warning under --json, with the sdist among the package's files", async () => {
		const { printed } = await pypib(
			["numpy==2.2.6", "--python", "3.12,3.14", "--dry-run", "--json"],
			numpy(),
			[],
		);
		const summary = summaryOf(printed);

		expect.soft(ownWarnings(summary)).toEqual([SDIST_FOR_314]);
		expect
			.soft(summary.packages[0].files.map((file: { filename: string }) => file.filename))
			.toEqual([NUMPY_312, NUMPY_SDIST]);
	});

	it("bundles a release that publishes no wheel by its sdist, and names its [build-system].requires", async () => {
		const { printed } = await pypib(
			["cryptography==45.0.7", "--python", "3.12", "--dry-run", "--json"],
			servable("cryptography"),
			[],
		);
		const summary = summaryOf(printed);

		expect.soft(summary.packages).toMatchObject([
			{
				name: "cryptography",
				tarball: expect.stringMatching(/\/cryptography-45\.0\.7\.tar\.gz$/),
			},
		]);
		expect
			.soft(summary.warnings)
			.toContain(
				"cryptography==45.0.7 has no wheel that installs where it is bundled, so its sdist cryptography-45.0.7.tar.gz is bundled, and pip builds it to install it. " +
					'The build needs "maturin>=1.8.6,<2", "cffi>=1.14; platform_python_implementation != \'PyPy\'", "setuptools!=74.0.0,!=74.1.0,!=74.1.1,!=74.1.2", which packall does not bundle for it.',
			);
	});

	it("keeps a run whose every interpreter a wheel serves under --no-sdist, records it, and repeats it to run again", async () => {
		const out = join(dir, "out");
		const { printed } = await pypib(
			["numpy==2.2.6", "--python", "3.12", "--no-sdist", "--layout", "flat", "--out", out],
			numpy(),
			[],
		);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));

		expect.soft(printed).not.toContain("warning:");
		expect
			.soft((await readdir(out)).toSorted())
			.toEqual([NUMPY_312, "IMPORT.md", "bundle-manifest.json"].toSorted());
		expect.soft(manifest.options).toMatchObject({ sdist: false });
		expect
			.soft(
				(
					await pypib(
						["numpy==2.2.6", "--python", "3.12", "--no-sdist", "--dry-run"],
						numpy(),
						[],
					)
				).printed,
			)
			.toContain("pypib numpy==2.2.6 --python 3.12 --no-sdist");
	});

	it("fails under --no-sdist naming the package, the interpreters no wheel serves and the sdist, downloading nothing", async () => {
		const { printed, log } = await pypib(
			["numpy==2.2.6", "--python", "3.12,3.14", "--no-sdist", "--out", join(dir, "out")],
			numpy(),
			[],
		);

		expect
			.soft(oneLine(printed))
			.toContain(
				"numpy==2.2.6 cannot be bundled: no wheel of it installs on Python 3.14, and --no-sdist leaves out its sdist numpy-2.2.6.tar.gz, which pip would build there. " +
					"Name the interpreters its wheels serve with --python, or the platforms with --platform, or drop --no-sdist.",
			);
		expect.soft(log.some((url) => url.includes(NUMPY_SDIST))).toBe(false);
	});

	it("fails under --no-sdist for a release that publishes no wheel", async () => {
		const { printed } = await pypib(
			["cryptography==45.0.7", "--python", "3.12", "--no-sdist", "--dry-run"],
			servable("cryptography"),
			[],
		);

		expect
			.soft(oneLine(printed))
			.toContain(
				"cryptography==45.0.7 cannot be bundled: it publishes no wheel, and --no-sdist leaves out its sdist cryptography-45.0.7.tar.gz, which pip would build.",
			);
	});

	describe("with a lock", () => {
		describe.each(["lock", "spec"])("with the %s first", (first) => {
			it.each([
				["3.12", "3.12", ["3.12"]],
				["3.12", "3.13", ["3.13", "3.12"]],
				[undefined, "3.13", ["3.13", "3.12", "3.11"]],
			] as const)(
				"records the interpreters of a per-spec archive for a %s pin beside a %s spec",
				async (locked, fresh, python) => {
					const out = join(dir, "out");
					const path = join(dir, "pylock.toml");
					const marker =
						locked === undefined ? "" : `marker = "python_version == '${locked}'"\n`;
					await writeFile(path, pylock([["numpy", "2.2.6"]]) + marker);
					const spec = numpyFor(fresh);
					const args = first === "lock" ? ["--file", path, spec] : [spec, "--file", path];
					await pypib(
						[
							...args,
							"--layout",
							"per-spec",
							"--python",
							"3.11,3.12,3.13",
							"--out",
							out,
						],
						numpy(),
						[],
					);
					expect(await readdir(out)).toEqual(["numpy==2.2.6.tgz"]);
					await checkNumpyArchive(out, spec, python, locked === undefined);
				},
			);
		});

		const lockOf = async (): Promise<string> => {
			const path = join(dir, "pylock.toml");
			await writeFile(path, pylock([["numpy", "2.2.6"]]));
			return path;
		};

		it.each([
			[["--python", "3.12"], [NUMPY_312], []],
			[["--python", "3.12,3.14"], [NUMPY_312, NUMPY_SDIST], [SDIST_FOR_314]],
		])(
			"bundles a lock's sdist only where no wheel serves the interpreters of %j",
			async (flags, files, warnings) => {
				const { printed } = await pypib(
					["--file", await lockOf(), ...flags, "--dry-run", "--json"],
					numpy(),
					[],
				);
				const summary = summaryOf(printed);

				expect
					.soft(
						summary.packages[0].files.map(
							(file: { filename: string }) => file.filename,
						),
					)
					.toEqual(files);
				expect.soft(ownWarnings(summary)).toEqual(warnings);
			},
		);

		it("fails a lock under --no-sdist where no wheel serves an interpreter", async () => {
			const { printed } = await pypib(
				["--file", await lockOf(), "--python", "3.12,3.14", "--no-sdist", "--dry-run"],
				numpy(),
				[],
			);

			expect
				.soft(oneLine(printed))
				.toContain(
					"numpy==2.2.6 cannot be bundled: no wheel of it installs on Python 3.14, and --no-sdist leaves out its sdist numpy-2.2.6.tar.gz",
				);
		});

		it("keeps a lock's package out of the environments its marker leaves out under --no-sdist", async () => {
			const path = join(dir, "pylock.toml");
			await writeFile(
				path,
				`${pylock([["numpy", "2.2.6"]])}marker = "sys_platform == 'darwin'"\n`,
			);
			const { printed } = await pypib(
				[
					"--file",
					path,
					"--python",
					"3.12",
					"--platform",
					"darwin-x64,win32-x64",
					"--no-sdist",
					"--dry-run",
					"--json",
				],
				numpy(),
				[],
			);
			const summary = summaryOf(printed);

			expect
				.soft(summary.packages[0].files.map((file: { filename: string }) => file.filename))
				.toEqual([NUMPY_312]);
			expect.soft(ownWarnings(summary)).toEqual([]);
		});

		it("adds to a lock's package only the interpreters a spec beside it settles on", async () => {
			const path = join(dir, "pylock.toml");
			await writeFile(
				path,
				`${pylock([["numpy", "2.2.6"]])}marker = "python_version == '3.12'"\n`,
			);
			const { printed } = await pypib(
				[
					"--file",
					path,
					"numpy==2.2.6",
					"--platform",
					"darwin-x64",
					"--no-sdist",
					"--dry-run",
					"--json",
				],
				numpy(),
				[],
			);
			const summary = summaryOf(printed);

			expect
				.soft(summary.packages[0].files.map((file: { filename: string }) => file.filename))
				.toEqual(NUMPY_WHEELS);
			expect.soft(printed).not.toContain("cannot be bundled");
		});

		it("fails a lock under --no-sdist where no file installs, rather than bundling every one", async () => {
			const { printed } = await pypib(
				["--file", await lockOf(), "--python", "3.9", "--no-sdist", "--dry-run"],
				numpy(),
				[],
			);

			expect
				.soft(oneLine(printed))
				.toContain(
					"numpy==2.2.6 cannot be bundled: no wheel of it installs on Python 3.9. Name the interpreters its wheels serve with --python",
				);
			expect.soft(printed).not.toContain("every file it publishes is bundled");
		});
	});

	it("warns of an sdist that the hashes pinned for one interpreter choose over the wheel pinned for another", async () => {
		const file = join(dir, "requirements.txt");
		await writeFile(
			file,
			`requests==2.32.3 ; python_version == "3.12" --hash=sha256:${await recordedSha256("requests", WHEEL)}\n` +
				`requests==2.32.3 ; python_version == "3.13" --hash=sha256:${await recordedSha256("requests", SDIST)}\n`,
		);
		const { printed } = await pypib([
			"--file",
			file,
			"--python",
			"3.12,3.13",
			"--dry-run",
			"--json",
		]);
		const summary = summaryOf(printed);

		expect
			.soft(summary.packages[0].files.map((each: { filename: string }) => each.filename))
			.toEqual([WHEEL, SDIST]);
		expect
			.soft(ownWarnings(summary))
			.toEqual([
				expect.stringContaining(
					`requests==2.32.3 has no wheel for Python 3.13, so its sdist ${SDIST} is bundled`,
				),
			]);
	});
});
