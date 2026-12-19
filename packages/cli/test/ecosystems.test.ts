import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
	link,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	stat,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";

import { NodeFileSystem } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Tar from "effect/encoding/Tar";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import type * as Terminal from "effect/Terminal";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Host } from "@packall/host";
import { makeBundleCommand, USER_AGENT } from "@packall/host/cli";
import { parseNpmrc, strictTls, TransportFailureVisibility } from "@packall/npm";
import { Npmrc, npmbCommand } from "@packall/npm/command";
import { Transport } from "@packall/plugin";
import { DEFAULT_INDEX, SIMPLE_JSON } from "@packall/pypi";
import { pypibCommand } from "@packall/pypi/command";
import pypiManifest from "@packall/pypi/package.json" with { type: "json" };
import cli from "../package.json" with { type: "json" };
import { bundleCommand, bundleCommandInput, flagDescriptors } from "../src/commands.js";
import { key, streamsOf } from "./printed-by.js";

const RC = "https://rc.example/";
const EXPERIMENTAL_PYPI = ["--experimental", "pypi"];
/** What a run that bundles from PyPI says once. */
const NOTICE =
	"PyPI support is experimental. Check that the bundle installs offline before you rely on it.";
const MIRROR = "https://mirror.example/";
const INDEX = "https://pypi.example/simple/";

const WHEEL = "demo-1.0-py3-none-any.whl";
const wheel = new TextEncoder().encode("a wheel");
const wheelUrl = `https://files.example/${WHEEL}`;
const sidecarUrl = `${wheelUrl}.metadata`;

/** A project page listing `demo` 1.0's one wheel, with a sidecar that names no dependency. */
const projectPage = () =>
	new Response(
		JSON.stringify({
			meta: { "api-version": "1.1" },
			name: "demo",
			files: [
				{
					filename: WHEEL,
					url: wheelUrl,
					hashes: { sha256: createHash("sha256").update(wheel).digest("hex") },
					"core-metadata": true,
				},
			],
		}),
		{ headers: { "content-type": SIMPLE_JSON } },
	);

const packument = (name: string) =>
	Response.json({
		name,
		"dist-tags": { latest: "1.0.0" },
		versions: {
			"1.0.0": {
				name,
				version: "1.0.0",
				dist: { tarball: `${RC}${name}/-/x-1.0.0.tgz` },
				...(name === "old" ? { deprecated: "use new" } : {}),
				...(name === "native" ? { os: ["linux", "win32"], cpu: ["x64"] } : {}),
			},
		},
	});

/**
 * Runs `command` with `argv` as typed. Every npm registry holds every name at 1.0.0
 * but `missing`, with `old` deprecated, and every PyPI index holds `demo` 1.0.
 * The host denied.example refuses every request with HTTP 403. The log names each
 * URL asked for. Given `keys`, the run can ask, and is typed them.
 */
const runAsTyped = async (
	command: typeof bundleCommand | typeof pypibCommand | typeof npmbCommand,
	argv: ReadonlyArray<string>,
	keys?: ReadonlyArray<Terminal.UserInput>,
	cwd?: string,
	fileSystem = NodeFileSystem.layer,
) => {
	const requests: Array<string> = [];
	let configLoads = 0;
	const userAgents = new Set<string | undefined>();
	const client = HttpClient.make((request, url) => {
		requests.push(url.href);
		userAgents.add(request.headers["user-agent"]);
		if (url.hostname === "denied.example") {
			return Effect.succeed(
				HttpClientResponse.fromWeb(request, new Response(null, { status: 403 })),
			);
		}
		const answer = url.href.endsWith("/demo/")
			? projectPage()
			: url.href === wheelUrl
				? new Response(wheel)
				: url.href === sidecarUrl
					? new Response("Metadata-Version: 2.1\nName: demo\nVersion: 1.0\n")
					: url.pathname === "/missing"
						? new Response("Not Found", { status: 404 })
						: packument(url.pathname.slice(1));

		return Effect.succeed(HttpClientResponse.fromWeb(request, answer));
	});

	const streams = await streamsOf(
		command,
		argv,
		Layer.mergeAll(
			fileSystem,
			Layer.succeed(Npmrc)({
				load: () => {
					configLoads++;
					return Effect.succeed({
						config: parseNpmrc(`registry=${RC}`, {}),
						sources: [],
						tls: strictTls,
						warnings: [],
					});
				},
			}),
			Layer.succeed(Transport)({
				layerFor: () => Layer.succeed(HttpClient.HttpClient)(client),
				canProbeRoot: false,
				readsEveryHeader: true,
				failureVisibility: TransportFailureVisibility.Detailed,
			}),
		),
		keys,
		cwd ? { cwd } : undefined,
	);

	return { ...streams, requests, userAgents, configLoads };
};

/**
 * Runs `command` as `runAsTyped` does, with `--experimental pypi` ahead of
 * `argv` to acknowledge PyPI when testing unrelated behavior.
 */
const run = (
	command: typeof bundleCommand | typeof pypibCommand | typeof npmbCommand,
	argv: ReadonlyArray<string>,
	keys?: ReadonlyArray<Terminal.UserInput>,
) => runAsTyped(command, command === bundleCommand ? [...EXPERIMENTAL_PYPI, ...argv] : argv, keys);

/** How many times `text` holds `part`. */
const count = (text: string, part: string) => text.split(part).length - 1;

/** Expects the help once and then one error block, all on stderr, with nothing on stdout. */
const expectUsageOnStderr = ({ stdout, stderr }: { stdout: string; stderr: string }) => {
	expect.soft(stdout).toBe("");
	expect.soft(count(stderr, "USAGE")).toBe(1);
	expect.soft(count(stderr, "ERROR")).toBe(1);
	expect.soft(stderr.indexOf("USAGE")).toBeLessThan(stderr.indexOf("ERROR"));
};

it.each([bundleCommand, npmbCommand])(
	"answers help and version without loading npm settings for %s",
	async (command) => {
		const help = await run(command, ["--help"]);
		const version = await run(command, ["--version"]);
		expect(help.configLoads).toBe(0);
		expect(version.configLoads).toBe(0);
	},
);

let dir = "";
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "packall-ecosystems-"));
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

const written = async (out: string, producer: string, version: string) =>
	Object.fromEntries(
		await Promise.all(
			(await readdir(out)).map(async (name) => {
				const content = await readFile(join(out, name), "utf8");
				if (name === "bundle-manifest.json") {
					const { tool, createdAt, ...rest } = JSON.parse(content);
					expect(tool).toEqual({ name: producer, version });
					expect(createdAt).toEqual(expect.any(String));
					return [name, rest] as const;
				}
				if (name === "IMPORT.md") {
					const stamp = content.match(/^Created \S+ by (.*)\.$/m);
					expect(stamp?.[1]).toBe(`${producer} ${version}`);
					return [name, content.replace(/^Created .*$/m, "")] as const;
				}
				return [name, content] as const;
			}),
		),
	);

describe("every command", () => {
	it("keeps the producing command’s identity after construction", async () => {
		const input = {
			name: "mirror",
			toolVersion: "8.7.6",
			ecosystems: [bundleCommandInput.ecosystems[0]] as const,
		};
		const command = makeBundleCommand(input);
		input.name = "later";
		input.toolVersion = "9.0.0";
		const preview = await run(command, ["ms", "--dry-run"]);
		expect(preview.stderr).toMatch(/^\s*mirror ms@latest\s*$/m);
		await run(command, ["ms", "--layout", "flat", "--out", dir]);
		const files = await written(dir, "mirror", "8.7.6");
		expect(Object.keys(files)).toEqual(
			expect.arrayContaining(["IMPORT.md", "bundle-manifest.json"]),
		);
	});

	it.each([
		[
			"packall",
			bundleCommand,
			"Use {ecosystem}: as in npm:react or pypi:requests==2.32.3",
			"npm",
			"Unprefixed values use npm unless you set --ecosystem",
		],
		[
			"npmb",
			npmbCommand,
			"Only the npm: prefix works, as in npm:react",
			"npm",
			"Unprefixed values still use npm",
		],
		[
			"pypib",
			pypibCommand,
			"Only the pypi: prefix works, as in pypi:requests==2.32.3",
			"pypi",
			"Unprefixed values still use PyPI",
		],
	] as const)(
		"%s marks only the inputs its parser routes",
		async (_, command, example, id, fallback) => {
			const { stdout } = await run(command, ["--help"]);
			const marked = stdout.split("\n").filter((line) => line.includes("[Ecosystem prefix"));
			expect(marked.map((line) => line.trim().split(/\s+/)[0])).toEqual([
				"spec...",
				"--spec,",
				"--spec-file,",
				"--registry,",
				"--force-spec",
			]);
			expect(marked[0]).toContain(`${example}. ${fallback}`);
			expect(marked[2]).toContain("[Ecosystem prefix per line]");
			expect(marked[2]).toContain("never the file path");
			expect(marked[3]).toContain(`${id}:https://mirror.example/`);
		},
	);

	it.each([
		["npmb", npmbCommand, /pypi:/],
		["pypib", pypibCommand, /npm:|\.npmrc/],
	] as const)("%s omits other ecosystems from help", async (_, command, foreign) => {
		const { stdout } = await run(command, ["--help"]);
		expect(stdout).not.toContain("--ecosystem");
		expect(stdout).not.toMatch(foreign);
	});

	it.each([
		["npmb", npmbCommand, "npm:ms", `npm:${MIRROR}`, `${MIRROR}ms`],
		["pypib", pypibCommand, "pypi:demo==1.0", `pypi:${INDEX}`, `${INDEX}demo/`],
	] as const)(
		"%s accepts its own prefix on specs and registries",
		async (_, command, spec, registry, url) => {
			const { requests } = await run(command, [
				"--spec",
				spec,
				"--registry",
				registry,
				"--dry-run",
			]);
			expect(requests).toContain(url);
		},
	);

	it.each([
		["packall", bundleCommand, ["demo@1.0.0"]],
		["packall -e pypi", bundleCommand, ["-e", "pypi", "demo==1.0"]],
		["npmb", npmbCommand, ["demo@1.0.0"]],
		["pypib", pypibCommand, ["demo==1.0"]],
	] as const)("%s names packall on each request", async (_, command, argv) => {
		const { requests, userAgents } = await run(command, [...argv, "--dry-run"]);

		expect.soft(requests).not.toEqual([]);
		expect.soft([...userAgents]).toEqual([USER_AGENT]);
	});
});

describe("packall -e pypi", () => {
	it("writes the same bundle as pypib apart from provenance", async () => {
		const argv = ["demo==1.0", "--layout", "flat"];
		await run(bundleCommand, ["-e", "pypi", ...argv, "--out", join(dir, "packall")]);
		await run(pypibCommand, [...argv, "--out", join(dir, "pypib")]);
		const fromPackall = await written(join(dir, "packall"), "packall", cli.version);

		expect
			.soft(Object.keys(fromPackall).toSorted())
			.toEqual(["IMPORT.md", "bundle-manifest.json", WHEEL].toSorted());
		expect
			.soft(fromPackall)
			.toEqual(await written(join(dir, "pypib"), "pypib", pypiManifest.version));
	});

	it("asks pypi.org, and takes a bare --registry as its index", async () => {
		const plain = await run(bundleCommand, ["-e", "pypi", "demo==1.0", "--dry-run"]);
		const given = await run(bundleCommand, [
			"-e",
			"pypi",
			"demo==1.0",
			"--registry",
			INDEX,
			"--dry-run",
		]);

		expect.soft(plain.requests).toEqual([`${DEFAULT_INDEX}demo/`, sidecarUrl]);
		expect.soft(given.requests).toEqual([`${INDEX}demo/`, sidecarUrl]);
	});
});

describe("a run with npm and PyPI specs", () => {
	it("asks each package's own registry", async () => {
		const { printed, requests } = await run(bundleCommand, [
			"ms",
			"pypi:demo==1.0",
			"--dry-run",
		]);
		const lines = printed.split("\n").map((line) => line.trim());

		expect.soft(requests).toEqual([`${RC}ms`, `${DEFAULT_INDEX}demo/`, sidecarUrl]);
		expect.soft(lines).toContain("pypi:demo → 1.0  (1 package in closure)");
		expect.soft(lines).toContain('packall --experimental pypi ms@latest "pypi:demo==1.0"');
	});

	it("hands --no-pypi:sdist to PyPI, whose wheel serves it, and repeats it to run again", async () => {
		const { printed } = await run(bundleCommand, [
			"ms",
			"pypi:demo==1.0",
			"--no-pypi:sdist",
			"--dry-run",
		]);
		const lines = printed.split("\n").map((line) => line.trim());

		expect.soft(lines).toContain("pypi:demo → 1.0  (1 package in closure)");
		expect
			.soft(lines)
			.toContain('packall --experimental pypi ms@latest "pypi:demo==1.0" --no-pypi:sdist');
	});

	it.each([
		[[MIRROR], [`${MIRROR}ms`, `${DEFAULT_INDEX}demo/`, sidecarUrl]],
		[[`pypi:${INDEX}`], [`${RC}ms`, `${INDEX}demo/`, sidecarUrl]],
		[
			[MIRROR, `pypi:${INDEX}`],
			[`${MIRROR}ms`, `${INDEX}demo/`, sidecarUrl],
		],
		[
			[`npm:${MIRROR}`, `pypi:${INDEX}`],
			[`${MIRROR}ms`, `${INDEX}demo/`, sidecarUrl],
		],
	])("with --registry %j, asks %j", async (registries, expected) => {
		const { requests } = await run(bundleCommand, [
			"ms",
			"pypi:demo==1.0",
			...registries.flatMap((value) => ["--registry", value]),
			"--dry-run",
		]);

		expect(requests).toEqual(expected);
	});

	it("builds no PyPI backend for a run with no PyPI spec, and says its --registry is not used", async () => {
		const { printed, requests } = await run(bundleCommand, [
			"ms",
			"--registry",
			`pypi:${INDEX}`,
			"--dry-run",
		]);

		expect.soft(requests).toEqual([`${RC}ms`]);
		expect
			.soft(printed)
			.toContain(
				`warning: --registry pypi:${INDEX} is not used: this run bundles no pypi package.`,
			);
	});

	it("keeps the unused wheel tag warning and dry-run preview under --quiet --log-level error", async () => {
		const { printed } = await run(bundleCommand, [
			"ms",
			"--platform",
			"manylinux_2_28_x86_64",
			"--dry-run",
			"--quiet",
			"--log-level",
			"error",
		]);

		expect
			.soft(printed)
			.toContain(
				"warning: --platform manylinux_2_28_x86_64 is not used: this run bundles no pypi package.",
			);
		expect.soft(printed).toContain("ms → 1.0.0  (1 package in closure)");
	});

	it("refuses a PyPI --registry value that is not an index URL, before asking anything", async () => {
		const { printed, requests } = await run(bundleCommand, [
			"pypi:demo==1.0",
			"--registry",
			"pypi:@acme=https://pypi.example/simple/",
			"--dry-run",
		]);

		expect.soft(printed).toContain("Unrecognised --registry value(s) for pypi:");
		expect.soft(requests).toEqual([]);
	});

	it.each([
		[
			[`pypi:https://user:FAKE_TOKEN@mirror.example/simple/`, `pypi:${INDEX}`],
			"https://<redacted>@mirror.example/simple/",
		],
		[
			[`pypi:${INDEX}`, `pypi:https://user:FAKE_TOKEN@mirror.example/simple/`],
			"https://<redacted>@mirror.example/simple/",
		],
		[
			[`pypi:https://user:FAKE_TOKEN\n@mirror.example/simple/`],
			"https://<redacted>@mirror.example/simple/",
		],
		[
			[`pypi:https:/user:FAKE_TOKEN@mirror.example/simple/`],
			"https:/<redacted>@mirror.example/simple/",
		],
		[
			[`pypi:https://user:FAKE_TOKEN with space@mirror.example/simple/`],
			"https://<redacted>@mirror.example/simple/",
		],
	])(
		"refuses a PyPI index URL holding credentials, and never prints them: %j",
		async (values, shown) => {
			const { printed, requests } = await run(bundleCommand, [
				"pypi:demo==1.0",
				...values.flatMap((value) => ["--registry", value]),
				"--dry-run",
			]);

			expect
				.soft(printed)
				.toContain(`${shown}: credentials in an index URL are not supported yet`);
			expect.soft(printed).not.toContain("FAKE_TOKEN");
			expect.soft(requests).toEqual([]);
		},
	);

	it.each([
		[
			"ms",
			"pypi:https://user:FAKE_TOKEN@mirror.example/simple/",
			"pypi:https://<redacted>@mirror.example/simple/",
		],
		[
			"ms",
			"pypi:https:/user:FAKE_TOKEN@mirror.example/simple/",
			"pypi:https:/<redacted>@mirror.example/simple/",
		],
		[
			"ms",
			"pypi:https://user:FAKE_TOKEN with space@mirror.example/simple/",
			"pypi:https://<redacted>@mirror.example/simple/",
		],
		[
			"pypi:demo==1.0",
			"npm:@acme=https://user:FAKE_TOKEN@mirror.example/",
			"npm:@acme=https://<redacted>@mirror.example/",
		],
	])(
		"masks the credentials of an unused --registry, in the warning and the echoed command: %s %s",
		async (spec, value, shown) => {
			const { printed } = await run(bundleCommand, [spec, "--registry", value, "--dry-run"]);

			expect.soft(printed).toContain(`warning: --registry ${shown} is not used`);
			expect
				.soft(printed.split("\n").find((line) => line.trim().startsWith("packall ")))
				.toContain(shown);
			expect.soft(printed).not.toContain("FAKE_TOKEN");
		},
	);

	it.each([
		["npm", "npm", "demo", true],
		["npm", "npm", "npm:demo", true],
		["npm", "npm", "demo@1.0.0", true],
		["npm", "npm", "pypi:demo", false],
		["npm", "pypi", "demo", false],
		["npm", "pypi", "npm:demo", false],
		["npm", "pypi", "demo@1.0.0", false],
		["npm", "pypi", "pypi:demo", true],
		["npm", "pypi", "pypi:demo==1.0", true],
		["npm", "pypi", "pypi:demo==2.0", false],
		["pypi", "pypi", "demo", true],
		["pypi", "pypi", "demo==1.0", true],
		["pypi", "npm", "demo", false],
		["pypi", "npm", "npm:demo@1.0.0", true],
	] as const)(
		"with %s as the default, takes the %s archive as named by --force-spec %s: %s",
		async (defaultId, existing, force, replaced) => {
			const out = join(dir, "out");
			// The root of the ecosystem that is not the default prints, and is named, with its id.
			const archives =
				defaultId === "npm"
					? { npm: "demo@1.0.0.tgz", pypi: "pypi+demo==1.0.tgz" }
					: { npm: "npm+demo@1.0.0.tgz", pypi: "demo==1.0.tgz" };
			const argv =
				defaultId === "npm"
					? ["demo@1.0.0", "pypi:demo==1.0"]
					: ["-e", "pypi", "npm:demo@1.0.0", "demo==1.0"];
			await run(bundleCommand, [...argv, "--layout", "per-spec", "--out", out]);
			// Only one archive is in the way, since an unnamed one stops the whole run.
			await rm(join(out, archives[existing === "npm" ? "pypi" : "npm"]));
			await writeFile(join(out, archives[existing]), "before");

			await run(bundleCommand, [
				...argv,
				"--layout",
				"per-spec",
				"--out",
				out,
				"--no-force",
				"--force-spec",
				force,
			]);

			expect((await readFile(join(out, archives[existing]), "utf8")) !== "before").toBe(
				replaced,
			);
		},
	);

	it.each([
		[
			"pypi:@acme=https://user:FAKE_TOKEN@mirror.example/simple/",
			"@acme=https://<redacted>@mirror.example/simple/",
		],
		[
			"pypi:https://user:FAKE_TOKEN@mirror.example:bad/simple/",
			"https://<redacted>@mirror.example:bad/simple/",
		],
		[
			"pypi:ftp://user:FAKE_TOKEN@mirror.example/simple/",
			"ftp://<redacted>@mirror.example/simple/",
		],
	])(
		"masks the credentials of a PyPI --registry value it refuses as not an index URL: %s",
		async (value, shown) => {
			const { printed } = await run(bundleCommand, [
				"pypi:demo==1.0",
				"--registry",
				value,
				"--dry-run",
			]);

			expect.soft(printed).toContain(shown);
			expect.soft(printed).not.toContain("FAKE_TOKEN");
		},
	);
});

/** Every path under `root`, relative to it and separated by `/`, a directory's ending in `/`. */
const tree = async (root: string): Promise<ReadonlyArray<string>> =>
	(await readdir(root, { recursive: true, withFileTypes: true }))
		.map((entry) => {
			const path = join(entry.parentPath, entry.name)
				.slice(root.length + 1)
				.replaceAll("\\", "/");
			return entry.isDirectory() ? `${path}/` : path;
		})
		.toSorted();

/** The path of each file in the gzipped tar at `path`, sorted. */
const archived = async (path: string): Promise<ReadonlyArray<string>> =>
	(
		await Effect.runPromise(
			Stream.make(new Uint8Array(gunzipSync(await readFile(path)))).pipe(
				Stream.pipeThroughChannel(Tar.decode()),
				Stream.mapEffect(({ header, body }) =>
					Effect.as(
						Stream.runDrain(body),
						header.type === "Directory" ? [] : [header.path],
					),
				),
				Stream.runCollect,
			),
		)
	)
		.flat()
		.toSorted();

/** The `--json` a run printed, without the lines before it. */
const jsonOf = (printed: string) => JSON.parse(printed.slice(printed.indexOf("{")));

/** The manifest in the gzipped tar at `path`, parsed. */
const archivedManifest = async (path: string) => {
	const texts = await Effect.runPromise(
		Stream.make(new Uint8Array(gunzipSync(await readFile(path)))).pipe(
			Stream.pipeThroughChannel(Tar.decode()),
			Stream.mapEffect(({ header, body }) =>
				Effect.map(Stream.runCollect(body), (chunks) =>
					header.path === "bundle-manifest.json"
						? [new TextDecoder().decode(Buffer.concat(chunks))]
						: [],
				),
			),
			Stream.runCollect,
		),
	);
	return JSON.parse(texts.flat().join(""));
};

/** The lines a dry run prints under "Would write in", trimmed. */
const plannedEntries = (printed: string): ReadonlyArray<string> => {
	const lines = printed.split("\n");
	const start = lines.findIndex((line) => line.trim().startsWith("Would write in"));
	if (start === -1) return [];
	const end = lines.findIndex((line, index) => index > start && line.trim() === "");
	return lines.slice(start + 1, end).map((line) => line.trim());
};

describe("the output of a run with npm and PyPI packages", () => {
	const specs = ["ms", "pypi:demo==1.0"];

	it.each(["dir", "single"] as const)(
		"nests each ecosystem's tree, the default's included, in a directory named for it under %s",
		async (layout) => {
			const out = join(dir, "out");
			await run(bundleCommand, [...specs, "--layout", layout, "--out", out]);
			const files =
				layout === "dir"
					? (await tree(out)).filter((path) => !path.endsWith("/"))
					: await archived(join(out, "bundle.tgz"));

			expect(files).toEqual([
				"IMPORT.md",
				"bundle-manifest.json",
				"npm/ms/-/ms-1.0.0.tgz",
				`pypi/simple/demo/${WHEEL}`,
				"pypi/simple/demo/index.html",
				"pypi/simple/index.html",
			]);
		},
	);

	it("records each file at its nested path, and writes a guide section for each ecosystem under its directory", async () => {
		const out = join(dir, "out");
		await run(bundleCommand, [...specs, "--layout", "dir", "--out", out]);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));
		const guide = await readFile(join(out, "IMPORT.md"), "utf8");

		expect
			.soft(
				manifest.packages.flatMap((entry: { files: ReadonlyArray<{ path: string }> }) =>
					entry.files.map((file) => file.path),
				),
			)
			.toEqual(["npm/ms/-/ms-1.0.0.tgz", `pypi/simple/demo/${WHEEL}`]);
		expect
			.soft(guide)
			.toContain("`npm/`: 1 package tarball(s), laid out exactly as an npm registry");
		expect.soft(guide).toContain("`pypi/`: 1 PyPI package(s) in a PEP 503 index");
		expect.soft(guide).toContain("## npm/\n\n### JFrog Artifactory");
		expect.soft(guide).toContain('jf rt upload "bundle/npm/(**)"');
		expect.soft(guide).not.toContain("tar -xzf");
		expect.soft(guide).toContain("## pypi/\n\n### pip");
		expect
			.soft(guide)
			.toContain(
				"PIP_CONFIG_FILE=/dev/null pip install --isolated --index-url file:///<absolute-path>/bundle/pypi/simple/ <package>",
			);
	});

	it("nests each ecosystem's flat files in a directory named for it", async () => {
		const out = join(dir, "out");
		await run(bundleCommand, [...specs, "--layout", "flat", "--out", out]);

		expect(await tree(out)).toEqual([
			"IMPORT.md",
			"bundle-manifest.json",
			"npm/",
			"npm/ms@1.0.0.tgz",
			"pypi/",
			`pypi/${WHEEL}`,
		]);
	});

	it.each([
		[[], true],
		[["--quiet"], false],
	])(
		"writes both per-spec archives and prints their paths on stdout with %j",
		async (flags, verbose) => {
			const out = join(dir, "out");
			const { stdout, stderr } = await run(bundleCommand, [...specs, "--out", out, ...flags]);

			const archives = ["ms@1.0.0.tgz", "pypi+demo==1.0.tgz"];
			expect.soft(await readdir(out)).toEqual(archives);
			expect.soft(stdout).toBe(archives.map((archive) => `${join(out, archive)}\n`).join(""));
			expect.soft(stderr).toContain("Done in ");
			expect.soft(stderr).toContain(`2 artifacts in ${out}`);
			expect.soft(stderr.includes("Resolving ")).toBe(verbose);
			const [, listing = ""] = stderr.split("Done in ");
			for (const archive of archives) {
				expect.soft(listing.includes(archive)).toBe(verbose);
			}
		},
	);

	it("keeps the requested JSON result under --quiet", async () => {
		const { printed } = await run(bundleCommand, [...specs, "--quiet", "--json", "--dry-run"]);
		expect(jsonOf(printed)).toMatchObject({ ok: true, dryRun: true, totals: { packages: 2 } });
	});

	it.each(["per-spec", "single", "dir", "flat"] as const)(
		"shows under --dry-run the entries a run then writes, under %s",
		async (layout) => {
			const out = join(dir, "out");
			const { printed } = await run(bundleCommand, [
				...specs,
				"--layout",
				layout,
				"--out",
				out,
				"--dry-run",
			]);
			await run(bundleCommand, [...specs, "--layout", layout, "--out", out]);
			const top = (await readdir(out, { withFileTypes: true }))
				.map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
				.toSorted();

			expect.soft(printed).toContain("Would write in");
			expect.soft(plannedEntries(printed)).toEqual(top);
		},
	);
});

describe("the manifest and --json of a run with npm and PyPI packages", () => {
	const specs = ["ms", "pypi:demo==1.0"];
	const sha256 = createHash("sha256").update(wheel).digest("hex");

	it("keys the registries by ecosystem, and writes one entry for each package with its files", async () => {
		const out = join(dir, "out");
		await run(bundleCommand, [...specs, "--layout", "dir", "--out", out]);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));

		expect.soft(manifest.manifestVersion).toBe(2);
		expect.soft(manifest.registries).toStrictEqual({
			npm: { url: RC },
			pypi: { url: DEFAULT_INDEX },
		});
		expect.soft(manifest.packages).toStrictEqual([
			{
				ecosystem: "npm",
				name: "ms",
				version: "1.0.0",
				reasons: ["root:ms@latest"],
				files: [
					{
						filename: "ms-1.0.0.tgz",
						path: "npm/ms/-/ms-1.0.0.tgz",
						url: `${RC}ms/-/x-1.0.0.tgz`,
						bytes: expect.any(Number),
					},
				],
			},
			{
				ecosystem: "pypi",
				name: "demo",
				version: "1.0",
				reasons: ["root:pypi:demo==1.0"],
				files: [
					{
						filename: WHEEL,
						path: `pypi/simple/demo/${WHEEL}`,
						url: wheelUrl,
						hashes: { sha256 },
						tags: ["py3-none-any"],
						bytes: wheel.byteLength,
					},
				],
			},
		]);
		expect.soft(manifest.totals.packages).toBe(2);
	});

	it.each(["dir", "single", "flat", "per-spec"] as const)(
		"lists in --json under %s the files the manifest records, and their bytes only once downloaded",
		async (layout) => {
			const out = join(dir, "out");
			const dry = jsonOf(
				(await run(bundleCommand, [...specs, "--layout", layout, "--json", "--dry-run"]))
					.printed,
			);
			const actual = jsonOf(
				(await run(bundleCommand, [...specs, "--layout", layout, "--out", out, "--json"]))
					.printed,
			);
			const manifests =
				layout === "per-spec"
					? [
							await archivedManifest(join(out, "ms@1.0.0.tgz")),
							await archivedManifest(join(out, "pypi+demo==1.0.tgz")),
						]
					: layout === "single"
						? [await archivedManifest(join(out, "bundle.tgz"))]
						: [JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"))];

			expect
				.soft(actual.roots.map((root: { ecosystem: string }) => root.ecosystem))
				.toEqual(["npm", "pypi"]);
			expect
				.soft(
					actual.packages.map(
						(pkg: { ecosystem: string; tarball: string; integrity: string | null }) => [
							pkg.ecosystem,
							pkg.tarball,
							pkg.integrity,
						],
					),
				)
				.toEqual([
					["npm", `${RC}ms/-/x-1.0.0.tgz`, null],
					["pypi", wheelUrl, null],
				]);
			expect
				.soft(actual.packages.map((pkg: { files: unknown }) => pkg.files))
				.toStrictEqual(
					manifests.flatMap((manifest) =>
						manifest.packages.map((entry: { files: unknown }) => entry.files),
					),
				);
			expect
				.soft(dry.packages.map((pkg: { files: unknown }) => pkg.files))
				.toStrictEqual(
					actual.packages.map((pkg: { files: ReadonlyArray<Record<string, unknown>> }) =>
						pkg.files.map(({ bytes: _, ...file }) => file),
					),
				);
		},
	);
});

describe("the output of a run with one ecosystem that is not the default", () => {
	it("does not nest, and names a per-spec archive for the root as printed", async () => {
		const out = join(dir, "out");
		const { printed } = await run(bundleCommand, ["pypi:demo==1.0", "--dry-run"]);
		await run(bundleCommand, ["pypi:demo==1.0", "--out", out]);

		expect.soft(printed).not.toContain("Would write in");
		expect.soft(await readdir(out)).toEqual(["pypi+demo==1.0.tgz"]);
	});

	it("keeps the simple/ index at the root of a dir", async () => {
		const out = join(dir, "out");
		await run(bundleCommand, ["pypi:demo==1.0", "--layout", "dir", "--out", out]);

		expect((await readdir(out)).toSorted()).toEqual([
			"IMPORT.md",
			"bundle-manifest.json",
			"simple",
		]);
	});

	it("names an npm root with its id when PyPI is the default", async () => {
		const out = join(dir, "out");
		await run(bundleCommand, ["-e", "pypi", "npm:ms", "--out", out]);

		expect(await readdir(out)).toEqual(["npm+ms@1.0.0.tgz"]);
	});
});

/** The one line a failed `--json` run writes, read as the document it is. */
const failureOf = (stderr: string) => {
	const lines = stderr.split("\n").filter((line) => line !== "");
	expect.soft(lines).toHaveLength(1);
	return JSON.parse(lines.at(-1) ?? "null");
};

describe("before the first request", () => {
	it.each([
		["--timeout", "0"],
		["--timeout", "2147483648"],
		["--concurrency", "0"],
		["-c", "-2"],
		["--retries", "-1"],
		["--max-versions", "0"],
		["--layout-threshold", "-1"],
		["--platform-threshold", "-1"],
	])("refuses %s %s without creating an output", async (flag, value) => {
		const result = await run(
			bundleCommand,
			["ms", "--json", "--out", join(dir, "out"), flag, value],
			[],
		);
		expect.soft(result.exits).toEqual([[2, "InputError"]]);
		expect.soft(result.stdout + result.prompts).toBe("");
		expect
			.soft(failureOf(result.stderr).error)
			.toMatchObject({ code: "input_invalid", message: expect.stringContaining(value) });
		expect.soft(result.requests).toEqual([]);
		expect.soft(await readdir(dir)).toEqual([]);
	});

	it.each(["--dry-run", "--non-interactive", "--yes", "--json"])(
		"never asks which lockfile under %s",
		async (flag) => {
			const file = join(dir, "package.json");
			await writeFile(file, JSON.stringify({ dependencies: { ms: "*" } }));
			await Promise.all(
				["package-lock.json", "pnpm-lock.yaml"].map((name) =>
					writeFile(join(dir, name), ""),
				),
			);
			const result = await run(
				bundleCommand,
				["--file", file, "--out", dir, "--interactive", flag],
				[],
			);
			expect.soft(result.exits).toEqual([[2, "InputError"]]);
			expect.soft(result.prompts).toBe("");
			expect.soft(result.stderr).toContain("2 lockfiles");
			expect.soft(result.requests).toEqual([]);
		},
	);
});

describe.each([{ flags: [] }, { flags: ["--accessible"] }])(
	"closing live input with $flags",
	({ flags }) => {
		it("does not start writing the default layout", async () => {
			const specs = Array.from({ length: 21 }, (_, index) => `pkg-${index}`);
			const result = await run(bundleCommand, [...specs, "--out", dir, ...flags], []);
			expect.soft(result.interrupted).toBe(true);
			expect.soft(result.prompts).toContain("How should it be laid out?");
			expect.soft(result.stdout).toBe("");
			expect.soft(result.requests.some((url) => url.endsWith(".tgz"))).toBe(false);
			expect.soft(await readdir(dir)).toEqual([]);
		});

		it("does not choose among lockfiles", async () => {
			const file = join(dir, "package.json");
			await writeFile(file, JSON.stringify({ dependencies: { ms: "*" } }));
			await Promise.all(
				["package-lock.json", "pnpm-lock.yaml"].map((name) =>
					writeFile(join(dir, name), ""),
				),
			);
			const result = await run(
				bundleCommand,
				["--file", file, "--out", dir, "--interactive", ...flags],
				[],
			);
			expect.soft(result.interrupted).toBe(true);
			expect.soft(result.prompts).toContain("2 lockfiles");
			expect.soft(result.prompts).toContain("Input ended");
			expect.soft(result.stdout).toBe("");
			expect.soft(result.exits).toEqual([]);
			expect.soft(result.requests).toEqual([]);
		});
		it("does not apply an earlier replacement when the next answer is missing", async () => {
			const files = ["ms@1.0.0.tgz", "other@1.0.0.tgz"];
			await Promise.all(files.map((file) => writeFile(join(dir, file), "original")));
			const result = await run(
				bundleCommand,
				["ms", "other", "--out", dir, ...flags],
				[key(flags.length ? "2" : "down"), key("enter")],
			);
			expect.soft(result.interrupted).toBe(true);
			expect.soft(result.prompts).toContain("(2 of 2)");
			expect.soft(result.stdout).toBe("");
			expect.soft(result.stderr).not.toContain("Nothing written");
			expect.soft(result.requests.some((url) => url.endsWith(".tgz"))).toBe(false);
			expect
				.soft(await Promise.all(files.map((file) => readFile(join(dir, file), "utf8"))))
				.toEqual(["original", "original"]);
		});
	},
);

describe("what a script reads from a run", () => {
	it("does not replace or create files on a dry run even with --force", async () => {
		const file = join(dir, "ms@1.0.0.tgz");
		await writeFile(file, "existing");
		const result = await run(
			bundleCommand,
			["ms", "other", "--interactive", "--dry-run", "--force", "--out", dir],
			[],
		);
		expect.soft(result.prompts + result.stdout).toBe("");
		expect.soft(result.exits).toEqual([]);
		expect.soft(await readdir(dir)).toEqual(["ms@1.0.0.tgz"]);
		expect.soft(await readFile(file, "utf8")).toBe("existing");
	});

	it.each(["--non-interactive", "--yes", "--json"])(
		"%s never authorizes a replacement",
		async (flag) => {
			const file = join(dir, "ms@1.0.0.tgz");
			await writeFile(file, "existing");
			const args = ["ms", "--interactive", "--out", dir, flag];
			const refused = await run(bundleCommand, args, []);
			expect.soft(refused.exits).toEqual([[1, "OutputError"]]);
			expect.soft(refused.prompts + refused.stdout).toBe("");
			expect.soft(await readFile(file, "utf8")).toBe("existing");
			const allowed = await run(
				bundleCommand,
				[...args, "--no-force", "--force-spec", "ms"],
				[],
			);
			expect.soft(allowed.exits).toEqual([]);
			expect.soft(allowed.prompts).toBe("");
			expect.soft(allowed.stdout).toContain("ms@1.0.0.tgz");
			expect.soft(await readFile(file, "utf8")).not.toBe("existing");
		},
	);

	const specs = ["ms", "pypi:demo==1.0"];

	it("writes one JSON document to stdout and nothing to stderr, and exits 0", async () => {
		const out = join(dir, "out");
		const { stdout, stderr, exits } = await run(bundleCommand, [
			...specs,
			"--out",
			out,
			"--json",
		]);
		const json = JSON.parse(stdout);

		expect.soft(stderr).toBe("");
		expect.soft(exits).toEqual([]);
		expect.soft(json.outcome).toBe("written");
		expect
			.soft(json.roots.map((root: { ecosystem: string }) => root.ecosystem))
			.toEqual(["npm", "pypi"]);
		expect
			.soft(json.artifacts.map((artifact: { status: string }) => artifact.status))
			.toEqual(["created", "created"]);
		expect.soft(json.kept).toEqual([]);
		expect.soft(json.skippedSpecs).toEqual([]);
	});

	it("prints no paths on stdout for a dry run", async () => {
		const { stdout, stderr } = await run(bundleCommand, [...specs, "--dry-run"]);

		expect.soft(stdout).toBe("");
		expect.soft(stderr).toContain("Would write in");
	});

	it("says a dry run planned its work and wrote nothing", async () => {
		const { stdout, stderr } = await run(bundleCommand, [...specs, "--json", "--dry-run"]);
		const json = JSON.parse(stdout);

		expect.soft(stderr).toBe("");
		expect.soft(json.outcome).toBe("planned");
		expect.soft(json.artifacts).toEqual([]);
	});

	it("reports a warning known before the work in the document, not on stderr", async () => {
		const { stdout, stderr } = await run(bundleCommand, [
			"ms",
			"--registry",
			`pypi:${INDEX}`,
			"--json",
			"--dry-run",
		]);

		expect.soft(stderr).toBe("");
		expect
			.soft(JSON.parse(stdout).warnings)
			.toContain(`--registry pypi:${INDEX} is not used: this run bundles no pypi package.`);
	});

	it.each([
		["npmb", npmbCommand, "ms", "", ""],
		["npmb scope", npmbCommand, "@acme/ms", "@acme=", "@acme="],
		["packall npm", bundleCommand, "ms", "npm:", ""],
		["pypib", pypibCommand, "demo", "", "pypi:"],
		["packall PyPI", bundleCommand, "pypi:demo", "pypi:", "pypi:"],
	] as const)(
		"%s masks both registries in the fallback warning",
		async (_, command, spec, prefix, shown) => {
			const first = "https://denied.example/";
			const second = "https://second.example/";
			const args = [
				spec,
				"--dry-run",
				"--registry",
				prefix + first + "?name=x y&token=FAKE_FIRST",
				"--registry",
				prefix + second + "?name=x y&token=FAKE_SECOND",
			];
			const text = await run(command, args);
			const json = await run(command, [...args, "--json"]);
			const warning =
				`--registry ${shown}${second}?<redacted> is never asked: ${first}?<redacted> is ahead of it. ` +
				"Pass --registry-fallback to ask it for a package the first does not know.";
			expect.soft(text.stderr).toContain(warning);
			const failure = failureOf(json.stderr);
			expect.soft(failure.error.code).toBe("authentication_failed");
			expect.soft(failure.warnings).toContain(warning);
			for (const result of [text, json]) {
				expect.soft(result.printed).not.toContain("FAKE_");
				expect.soft(result.requests[0]).toContain(first + "?name=x%20y&token=FAKE_FIRST");
				expect.soft(result.requests.join(" ")).not.toContain(second);
			}
		},
	);

	it("masks the npm catch-all that replaces the default even with fallback", async () => {
		const result = await run(npmbCommand, [
			"ms",
			"--dry-run",
			"--json",
			"--registry-fallback",
			"--registry",
			"https://default.example/?name=x y&token=FAKE_DEFAULT",
			"--registry",
			"*=https://mirror.example/?name=x y&token=FAKE_MIRROR",
		]);
		expect.soft(result.printed).not.toContain("FAKE_");
		expect
			.soft(JSON.parse(result.stdout).warnings)
			.toContain(
				"--registry https://default.example/?<redacted> is never asked: *=https://mirror.example/?<redacted> replaces the default registry.",
			);
	});

	it("writes invalid input as one failure document on stderr, and exits 2", async () => {
		const { stdout, stderr, exits } = await run(bundleCommand, ["--json"]);
		const failure = failureOf(stderr);

		expect.soft(stdout).toBe("");
		expect.soft(exits).toEqual([[2, "InputError"]]);
		expect.soft(failure).toMatchObject({ ok: false, error: { code: "input_invalid" } });
		expect.soft(failure.error.message).toContain("Nothing to bundle.");
		expect.soft(failure.warnings).toEqual([]);
	});

	it.each([
		[pypibCommand, [], "pypib"],
		[bundleCommand, ["-e", "pypi"], "packall --experimental pypi --ecosystem pypi"],
	] as const)("suggests PyPI inputs for %s with %j", async (command, args, prefix) => {
		const { stdout, stderr, exits } = await run(command, args);
		expect(stdout).toBe("");
		expect(exits).toEqual([[2, "InputError"]]);
		expect(stderr).toContain(prefix + " requests==2.32.3");
		expect(stderr).toContain(prefix + " --file pyproject.toml");
	});

	it("writes a flag the parser refuses as a failure document, without the help", async () => {
		const { stdout, stderr, failed } = await run(bundleCommand, [
			"ms",
			"--layout",
			"nonsense",
			"--json",
		]);

		expect.soft(stdout).toBe("");
		expect.soft(failed).toBe(true);
		expect.soft(failureOf(stderr)).toMatchObject({
			ok: false,
			error: { code: "invalid_value", context: { flag: "layout" } },
		});
	});

	it.each([[["--json", "false"]], [["--json=false"]]])(
		"prints the help and the error block for a refused flag with %j",
		async (flags) => {
			const result = await run(bundleCommand, ["ms", ...flags, "--layout", "nonsense"]);

			expectUsageOnStderr(result);
			expect.soft(result.stderr).toContain('Invalid value for flag --layout: "nonsense"');
		},
	);

	it.each([bundleCommand, npmbCommand, pypibCommand])(
		"prints the help and then the error block on stderr alone for a refused flag to %s",
		async (command) => {
			const result = await run(command, ["ms", "--layout", "nonsense"]);

			expectUsageOnStderr(result);
			expect.soft(result.stderr).toContain('Invalid value for flag --layout: "nonsense"');
			expect.soft(result.failed).toBe(true);
			expect.soft(result.requests).toEqual([]);
			expect.soft(result.configLoads).toBe(0);
		},
	);

	it.each([["--help"], ["--version"]])(
		"keeps %s on stdout, ahead of a flag the parser refuses",
		async (flag) => {
			const result = await run(bundleCommand, [flag, "--nonsense"]);

			expect.soft(result.stdout).not.toBe("");
			expect.soft(result.stderr).toBe("");
		},
	);

	it("writes a failure during the run as a document naming the package, and exits 1", async () => {
		const { stdout, stderr, exits } = await run(bundleCommand, [
			"missing",
			"--json",
			"--dry-run",
		]);

		expect.soft(stdout).toBe("");
		expect.soft(exits).toEqual([[1, "PackageNotFoundError"]]);
		expect.soft(failureOf(stderr)).toMatchObject({
			error: { code: "package_not_found", context: { name: "missing" } },
		});
	});

	it("prints a failure during the run as prose without --json", async () => {
		const { stdout, stderr, exits } = await run(bundleCommand, ["missing", "--dry-run"]);

		expect.soft(stdout).toBe("");
		expect.soft(exits).toEqual([[1, "PackageNotFoundError"]]);
		expect.soft(stderr).toContain("Package not found");
	});

	it.each([
		["pypib", pypibCommand, "demo", "https://denied.example/simple/"],
		["packall", bundleCommand, "pypi:demo", "pypi:https://denied.example/simple/"],
	] as const)(
		"%s suggests an accessible Simple API index on a PyPI refusal",
		async (_, command, spec, registry) => {
			const args = [spec, "--registry", registry + "?name=x y&token=FAKE_QUERY", "--dry-run"];
			const text = await run(command, args);
			const json = await run(command, [...args, "--json"]);
			const { error } = failureOf(json.stderr);
			expect.soft(error).toMatchObject({
				code: "authentication_failed",
				context: { status: 403, registry: "https://denied.example/simple/?<redacted>" },
			});
			for (const result of [text, json]) {
				expect.soft(result.exits).toEqual([[1, "AuthenticationError"]]);
				expect.soft(result.requests).toHaveLength(1);
				expect.soft(result.requests[0]).toContain("?name=x%20y&token=FAKE_QUERY");
				expect.soft(result.printed).not.toMatch(/\.npmrc|NPM_TOKEN|FAKE_QUERY/);
			}
			expect
				.soft(error.message)
				.toContain("Simple API index that allows access without authentication");
			expect.soft(text.stderr).toContain(error.message);
		},
	);

	it("shows npm's path-specific token key without copying URL secrets", async () => {
		const registry =
			"https://user:FAKE_TOKEN@denied.example/api/npm/?name=x y&token=FAKE_QUERY";
		const args = ["ms", "--registry", registry, "--dry-run"];
		const text = await run(npmbCommand, args);
		const json = await run(npmbCommand, [...args, "--json"]);
		const { error } = failureOf(json.stderr);
		expect.soft(error).toMatchObject({
			code: "authentication_failed",
			context: {
				status: 403,
				registry: "https://<redacted>@denied.example/api/npm/?<redacted>",
			},
		});
		expect
			.soft(error.message)
			.toContain('rejected the request with HTTP 403 while fetching "ms".');
		expect.soft(error.message).toContain("Add credentials to your .npmrc");
		expect.soft(error.message).toContain("//denied.example/api/npm/:_authToken=${NPM_TOKEN}");
		expect.soft(text.stderr).toContain(error.message);
		for (const result of [text, json]) {
			expect.soft(result.requests[0]).toContain("?name=x%20y&token=FAKE_QUERY");
			expect.soft(result.printed).not.toContain("FAKE_");
		}
	});

	it("never writes an index URL's credentials into a failure document", async () => {
		const { stderr } = await run(bundleCommand, [
			"pypi:demo==1.0",
			"--registry",
			"pypi:https://user:FAKE_TOKEN@mirror.example/simple/?token=FAKE_QUERY",
			"--json",
			"--dry-run",
		]);

		expect.soft(failureOf(stderr).ok).toBe(false);
		expect.soft(stderr).not.toContain("FAKE_TOKEN");
		expect.soft(stderr).not.toContain("FAKE_QUERY");
	});

	it("marks an artifact that replaced an earlier one, and refuses to replace one unasked", async () => {
		const out = join(dir, "out");
		await run(bundleCommand, ["ms", "--out", out]);
		const forced = await run(bundleCommand, ["ms", "--out", out, "--force", "--json"]);
		const refused = await run(bundleCommand, ["ms", "--out", out, "--json"]);

		expect.soft(JSON.parse(forced.stdout)).toMatchObject({
			outcome: "written",
			artifacts: [{ status: "replaced" }],
		});
		expect.soft(refused.stdout).toBe("");
		expect.soft(refused.exits).toEqual([[1, "OutputError"]]);
		expect.soft(failureOf(refused.stderr)).toMatchObject({
			error: { code: "output_exists", context: { files: ["ms@1.0.0.tgz"] } },
		});
	});

	it("keeps what the plan warned about in the document of a run refused at writing", async () => {
		const out = join(dir, "out");
		await run(bundleCommand, ["old", "--out", out]);
		const { stdout, stderr } = await run(bundleCommand, ["old", "--out", out, "--json"]);
		const failure = failureOf(stderr);

		expect.soft(stdout).toBe("");
		expect.soft(failure.error.code).toBe("output_exists");
		expect.soft(failure.warnings).toEqual([expect.stringContaining("is deprecated: use new")]);
	});

	it("marks a flat run's package file that was already there as replaced", async () => {
		const out = join(dir, "out");
		await run(bundleCommand, ["ms", "--layout", "flat", "--out", out]);
		await rm(join(out, "bundle-manifest.json"));
		await rm(join(out, "IMPORT.md"));
		const { stdout } = await run(bundleCommand, [
			"ms",
			"--layout",
			"flat",
			"--out",
			out,
			"--json",
		]);
		const statuses = Object.fromEntries(
			JSON.parse(stdout).artifacts.map((artifact: { path: string; status: string }) => [
				artifact.path.slice(out.length + 1),
				artifact.status,
			]),
		);

		expect(statuses).toEqual({
			"ms@1.0.0.tgz": "replaced",
			"bundle-manifest.json": "created",
			"IMPORT.md": "created",
		});
	});

	it("says in the summary which artifact it replaced", async () => {
		const out = join(dir, "out");
		await run(bundleCommand, ["ms", "--out", out]);
		const { stdout, stderr, exits } = await run(bundleCommand, ["ms", "--out", out, "--force"]);

		expect.soft(exits).toEqual([]);
		expect.soft(stdout).toBe(`${join(out, "ms@1.0.0.tgz")}\n`);
		expect.soft(stderr).toContain("(1 package, replaced)");
		expect.soft(stderr).toContain("1 artifact in");
		expect.soft(stderr).toContain(", 1 replaced");
	});

	it("says a run that kept every existing output wrote nothing, and exits 0", async () => {
		const out = join(dir, "out");
		const target = join(out, "team.json");
		await run(bundleCommand, ["ms", "--out", out]);
		await writeFile(target, "original");
		const { stdout, stderr, exits } = await run(
			bundleCommand,
			["ms", "--out", out, "--save-config", target],
			[key("down"), key("enter"), key("enter")],
		);

		expect.soft(await readFile(target, "utf8")).toBe("original");
		expect.soft(stdout).toBe("");
		expect.soft(exits).toEqual([]);
		expect.soft(stderr).toContain("Nothing written: kept 1 existing file in");
		expect.soft(stderr).toContain("ms@1.0.0.tgz");
	});

	const overwriteModes = ["dir", "flat"].flatMap((layout) => [
		{ layout, flags: [], replace: key("down") },
		{ layout, flags: ["--accessible"], replace: key("2") },
	]);
	it.each(overwriteModes)(
		"Enter keeps the $layout manifest with $flags and skips the whole bundle",
		async ({ layout, flags }) => {
			const out = join(dir, "out");
			const tarball = layout === "flat" ? "ms@1.0.0.tgz" : "ms/-/ms-1.0.0.tgz";
			await mkdir(join(out, "ms", "-"), { recursive: true });
			const files = ["bundle-manifest.json", "IMPORT.md", tarball, "ms/other.txt"];
			await Promise.all(files.map((file) => writeFile(join(out, file), file)));
			const before = await tree(out);

			const result = await run(
				bundleCommand,
				[
					"ms",
					"other",
					"--layout",
					layout,
					"--out",
					out,
					"--save-config",
					join(out, "team.json"),
					...flags,
				],
				[key("enter")],
			);

			expect.soft(result.failed).toBe(false);
			expect.soft(result.exits).toEqual([]);
			expect.soft(result.prompts).toContain("Keep the manifest and skip this bundle");
			expect.soft(result.prompts).not.toContain("IMPORT.md already exists");
			expect.soft(result.requests.some((url) => url.endsWith(".tgz"))).toBe(false);
			expect.soft(result.stdout).toBe("");
			expect.soft(result.stderr).toContain("Nothing written");
			expect.soft(result.stderr).toContain("bundle-manifest.json");
			expect.soft(result.stderr).not.toContain("replaced");
			expect.soft(await tree(out)).toEqual(before);
			const after = await Promise.all(files.map((file) => readFile(join(out, file), "utf8")));
			expect.soft(after).toEqual(files);
		},
	);

	it.each(["flat", "dir"])(
		"plans, refuses or replaces the %s manifest without prompting under --json",
		async (layout) => {
			const out = join(dir, "out");
			await mkdir(out);
			const manifest = join(out, "bundle-manifest.json");
			await writeFile(manifest, "old manifest");
			const args = ["ms", "--layout", layout, "--out", out, "--json"];
			const dry = await run(bundleCommand, [...args, "--dry-run"], []);
			const refused = await run(bundleCommand, args, []);

			expect.soft(JSON.parse(dry.stdout)).toMatchObject({ outcome: "planned", kept: [] });
			expect.soft(refused.stdout).toBe("");
			expect.soft(refused.exits).toEqual([[1, "OutputError"]]);
			expect.soft(failureOf(refused.stderr).error.code).toBe("output_exists");
			expect.soft(await readFile(manifest, "utf8")).toBe("old manifest");

			const forced = await run(bundleCommand, [...args, "--force"], []);
			expect.soft(dry.prompts + refused.prompts + forced.prompts).toBe("");
			expect.soft(JSON.parse(forced.stdout)).toMatchObject({
				outcome: "written",
				kept: [],
				artifacts: expect.arrayContaining([
					expect.objectContaining({ status: "replaced" }),
				]),
			});
		},
	);

	it.each(overwriteModes)(
		"can replace the $layout manifest with $flags and still keep the guide",
		async ({ layout, flags, replace }) => {
			const out = join(dir, "out");
			await mkdir(out);
			await writeFile(join(out, "bundle-manifest.json"), "old manifest");
			await writeFile(join(out, "IMPORT.md"), "old guide");
			const result = await run(
				bundleCommand,
				["ms", "--layout", layout, "--out", out, ...flags],
				[replace, key("enter"), key("enter")],
			);

			expect.soft(result.failed).toBe(false);
			expect.soft(result.exits).toEqual([]);
			expect.soft(result.prompts).toContain("IMPORT.md already exists");
			expect.soft(result.stdout).not.toBe("");
			expect.soft(result.stdout).not.toContain("IMPORT.md");
			expect.soft(result.stderr).toContain("1 replaced");
			expect.soft(await readFile(join(out, "IMPORT.md"), "utf8")).toBe("old guide");
			const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));
			expect.soft(manifest.tool).toEqual({ name: "packall", version: cli.version });
			expect.soft(manifest.packages).toHaveLength(1);
		},
	);

	it.each(["flat", "dir"] as const)(
		"keeps only the import guide and writes the rest of the %s bundle",
		async (layout) => {
			const out = join(dir, "out");
			const target = join(out, "team.json");
			await mkdir(out, { recursive: true });
			await writeFile(join(out, "IMPORT.md"), "sentinel\n");
			const { stdout, stderr, exits } = await run(
				bundleCommand,
				["ms", "--layout", layout, "--out", out, "--save-config", target, "--no-prod"],
				[key("enter")],
			);

			expect.soft(exits).toEqual([]);
			expect(JSON.parse(await readFile(target, "utf8"))).toMatchObject({ prod: false });
			expect.soft(await readFile(join(out, "IMPORT.md"), "utf8")).toBe("sentinel\n");
			const files = await tree(out);
			expect.soft(files).toContain("bundle-manifest.json");
			expect.soft(files).toContain(layout === "flat" ? "ms@1.0.0.tgz" : "ms/-/ms-1.0.0.tgz");
			expect.soft(stdout).not.toBe("");
			expect.soft(stdout).not.toContain("IMPORT.md");
			expect.soft(stderr).toContain("kept 1 existing file, not rebuilt:");
			expect.soft(stderr).not.toContain("replaced");
		},
	);

	it.each(["flat", "dir"])(
		"reports no writes under %s when all inputs and outputs are skipped",
		async (layout) => {
			const requirements = join(dir, "requirements.txt");
			await writeFile(requirements, "backport; python_version < '3.10'\n");
			const out = join(dir, "out");
			await mkdir(out);
			const files = ["IMPORT.md", "bundle-manifest.json"];
			await Promise.all(files.map((file) => writeFile(join(out, file), file)));

			const { stdout, stderr, exits } = await run(
				pypibCommand,
				["--file", requirements, "--python", "3.12", "--layout", layout, "--out", out],
				[key("enter")],
			);

			expect.soft(exits).toEqual([]);
			expect.soft(stdout).toBe("");
			expect.soft(stderr).toContain("Nothing written");
			expect.soft(stderr).not.toContain("replaced");
			expect.soft((await readdir(out)).toSorted()).toEqual(files);
			const contents = await Promise.all(
				files.map((file) => readFile(join(out, file), "utf8")),
			);
			expect.soft(contents).toEqual(files);
		},
	);

	it("lists a requirement whose condition holds nowhere as skipped", async () => {
		const requirements = join(dir, "requirements.txt");
		await writeFile(requirements, "demo==1.0\nbackport; python_version < '3.10'\n");
		const { stdout, stderr, exits } = await run(bundleCommand, [
			"npm:ms",
			"--ecosystem",
			"pypi",
			"--file",
			requirements,
			"--python",
			"3.12",
			"--json",
			"--dry-run",
		]);
		const json = JSON.parse(stdout);

		expect.soft(stderr).toBe("");
		expect.soft(exits).toEqual([]);
		expect
			.soft(json.roots.map((root: { raw: string }) => root.raw))
			.toEqual(["npm:ms", "demo==1.0"]);
		expect.soft(json.skippedSpecs).toEqual([
			{
				ecosystem: "pypi",
				raw: "backport; python_version < '3.10'",
				reason: "no-environment",
			},
		]);
	});

	it("says a run whose every requirement was skipped wrote nothing", async () => {
		const requirements = join(dir, "requirements.txt");
		await writeFile(requirements, "backport==1.0; python_version < '3.10'\n");
		const { stdout, stderr, exits } = await run(pypibCommand, [
			"--file",
			requirements,
			"--python",
			"3.12",
			"--out",
			join(dir, "out"),
			"--json",
		]);
		const json = JSON.parse(stdout);

		expect.soft(stderr).toBe("");
		expect.soft(exits).toEqual([]);
		expect.soft(json.outcome).toBe("unchanged");
		expect.soft(json.artifacts).toEqual([]);
		expect.soft(json.kept).toEqual([]);
		expect.soft(json.skippedSpecs).toHaveLength(1);
		expect.soft(json.warnings).toContain(NOTICE);
		const text = await run(pypibCommand, ["--file", requirements, "--python", "3.12"]);
		expect.soft(noticesIn(text.stderr)).toBe(1);
		expect(text.stdout).toBe("");
		expect(text.stderr).toContain("Nothing written in .");
	});

	it("never writes the credentials of a file's URL into the document", async () => {
		const requirements = join(dir, "requirements.txt");
		await writeFile(
			requirements,
			[
				"demo==1.0",
				"backport==1.0; python_version < '3.10'",
				"https://user:FAKE_TOKEN@files.example/extra-1.0-py3-none-any.whl",
				"",
			].join("\n"),
		);
		const { stdout, stderr } = await run(pypibCommand, [
			"--file",
			requirements,
			"--python",
			"3.12",
			"--json",
			"--dry-run",
		]);
		const json = JSON.parse(stdout);

		expect.soft(stderr).toBe("");
		expect.soft(stdout).not.toContain("FAKE_TOKEN");
		expect.soft(json.warnings.join("\n")).toContain("files.example");
		expect.soft(json.skippedSpecs).toEqual([
			{
				ecosystem: "pypi",
				raw: "backport==1.0; python_version < '3.10'",
				reason: "no-environment",
			},
		]);
	});

	it("never writes the credentials of a URL a file includes into the document", async () => {
		const requirements = join(dir, "requirements.txt");
		await writeFile(
			requirements,
			"-r https://user:FAKE_TOKEN@mirror.example/other.txt?token=FAKE_QUERY\ndemo==1.0\n",
		);
		const { stdout, stderr, exits } = await run(pypibCommand, [
			"--file",
			requirements,
			"--json",
		]);

		expect.soft(stdout).toBe("");
		expect.soft(exits).toEqual([[1, "InvalidInputFileError"]]);
		expect.soft(failureOf(stderr)).toMatchObject({ error: { code: "input_file_invalid" } });
		expect.soft(stderr).not.toContain("FAKE_TOKEN");
		expect.soft(stderr).not.toContain("FAKE_QUERY");
	});

	it.each([
		{
			source: "argv",
			exit: [2, "InputError"],
			details: ["files.example"],
			error: { code: "input_invalid", context: {} },
		},
		{
			source: "file",
			exit: [1, "InvalidInputFileError"],
			details: ["(line 1)", "(line 2)", "(line 3)"],
			error: {
				code: "input_file_invalid",
				context: { path: expect.stringContaining("specs.txt") },
			},
		},
	])(
		"masks rejected URLs and their reasons from $source",
		async ({ source, exit, details, error }) => {
			const rejected = [
				"demo @ https://first last:FAKE_TOKEN@files.example/a.whl?FAKE_QUERY",
				"demo @ https://first:FAKE_TOKEN with spaces@files.example/a.whl?name=x y&FAKE_QUERY",
				"https://FAKETOKEN@files.example/a.whl?FAKE_QUERY",
			];
			const file = join(dir, "specs.txt");
			await writeFile(file, rejected.join("\n"));
			const args = source === "file" ? ["--spec-file", file] : rejected;
			const text = await run(pypibCommand, [...args, "--dry-run"]);
			const json = await run(pypibCommand, [...args, "--dry-run", "--json"]);
			for (const result of [text, json]) {
				expect(result.exits).toEqual([exit]);
				expect(result.stdout).toBe("");
				expect(result.stderr).toContain("3 invalid spec(s)");
				expect(result.printed).not.toContain("FAKE");
				for (const detail of details) expect(result.stderr).toContain(detail);
			}
			expect(failureOf(json.stderr)).toMatchObject({ error });
		},
	);

	it("redacts all of a query that holds an apostrophe, in a failure and in a warning", async () => {
		const url = "https://user:FAKE_TOKEN@files.example/demo.whl?name=O'Reilly&token=FAKE_QUERY";
		const refused = await run(pypibCommand, [`demo @ ${url}`, "--json", "--dry-run"]);
		const requirements = join(dir, "requirements.txt");
		await writeFile(requirements, `demo==1.0\n${url}\n`);
		const warned = await run(pypibCommand, ["--file", requirements, "--json", "--dry-run"]);
		const refusedText = await run(pypibCommand, [`demo @ ${url}`, "--dry-run"]);
		const warnedText = await run(pypibCommand, ["--file", requirements, "--dry-run"]);

		expect.soft(refused.stdout).toBe("");
		expect.soft(failureOf(refused.stderr).ok).toBe(false);
		expect.soft(warned.stderr).toBe("");
		expect.soft(JSON.parse(warned.stdout).warnings.join("\n")).toContain("files.example");
		for (const text of [refused.stderr, warned.stdout, refusedText.stderr, warnedText.stderr]) {
			expect.soft(text).toContain("files.example");
			expect.soft(text).not.toContain("FAKE_TOKEN");
			expect.soft(text).not.toContain("FAKE_QUERY");
		}
	});

	describe.each([
		["--file", "file"],
		["-f", "file"],
		["--spec-file", "spec-file"],
		["--specs-file", "spec-file"],
		["--npmrc", "npmrc"],
	])("URLs rejected by %s", (option, flag) => {
		it.each(["https://", "http://", "ftp://", "ftp:"])(
			"omits both copies of a %s URL in JSON and text",
			async (scheme) => {
				const args = [
					option,
					`${scheme}FAKE_USER:two FAKE_TOKEN@mirror.example/config?token=FAKE_QUERY#FAKE_FRAGMENT`,
				];
				const { stdout, stderr, failed, requests } = await run(bundleCommand, [
					"--json",
					...args,
				]);

				expect.soft(failed).toBe(true);
				expect.soft(requests).toEqual([]);
				expect.soft(stdout).toBe("");
				expect.soft(JSON.parse(stderr)).toMatchObject({
					ok: false,
					error: { code: "invalid_value", context: { flag } },
				});
				expect.soft(stderr).not.toContain("FAKE_");

				const text = await run(bundleCommand, args);
				expect.soft(text.failed).toBe(true);
				expect.soft(text.requests).toEqual([]);
				expectUsageOnStderr(text);
				expect.soft(text.stderr).toContain("a local file path");
				expect.soft(text.printed).not.toContain("FAKE_");
			},
		);
	});

	it.each([
		[["--file", "ftp:mirror.example?token=FAKE_QUERY"], "invalid_value"],
		[["--npmrc", "FTP:mirror.example#FAKE_FRAGMENT"], "invalid_value"],
		[["--timeout", "https://user:FAKE_TOKEN@mirror.example/"], "invalid_value"],
		[["--registryhttps://user:FAKE_TOKEN@mirror.example"], "unknown_flag"],
		[["--registryftp:mirror.example?FAKE_QUERY"], "unknown_flag"],
	] as const)("omits secrets from parser errors for %j", async (args, code) => {
		const json = await run(bundleCommand, ["--json", ...args]);
		expect.soft(json.stdout).toBe("");
		expect.soft(failureOf(json.stderr)).toMatchObject({ error: { code } });
		const text = await run(bundleCommand, args);
		expectUsageOnStderr(text);
		expect.soft(text.stderr).toContain("<redacted>");
		expect.soft(json.printed + text.printed).not.toContain("FAKE_");
	});
});

/** How many times `text` holds the experimental notice. */
const noticesIn = (text: string) => text.split(NOTICE).length - 1;

describe("PyPI behind --experimental in packall", () => {
	const write = async (name: string, content: string) => {
		const path = join(dir, name);
		await writeFile(path, content);
		return path;
	};

	// Each way a run comes to bundle from PyPI.
	const routes = [
		["a prefixed spec", async () => ["pypi:demo==1.0"]],
		["--ecosystem pypi", async () => ["-e", "pypi", "demo==1.0"]],
		["npm and PyPI specs", async () => ["ms", "pypi:demo==1.0"]],
		[
			"a --spec-file line",
			async () => ["--spec-file", await write("specs.txt", "pypi:demo==1.0\n")],
		],
		[
			"a requirements file",
			async () => ["-e", "pypi", "--file", await write("requirements.txt", "demo==1.0\n")],
		],
		[
			"a pylock.toml",
			async () => [
				"-e",
				"pypi",
				"--file",
				await write(
					"pylock.toml",
					'lock-version = "1.0"\ncreated-by = "test"\n\n[[packages]]\nname = "demo"\nversion = "1.0"\n',
				),
			],
		],
	] as const;

	it.each(routes)("denies %s under explicit deny policy before any request", async (_, argv) => {
		const args = ["--experimental-policy", "deny", ...(await argv())];
		const text = await runAsTyped(bundleCommand, [...args, "--dry-run"]);
		const json = await runAsTyped(bundleCommand, [...args, "--dry-run", "--json"]);

		expect.soft(text.exits).toEqual([[2, "ExperimentalNotEnabledError"]]);
		expect(text.configLoads).toBe(0);
		expect.soft(text.stdout).toBe("");
		expect.soft(text.stderr).toContain("PyPI is experimental, and this run bundles from it.");
		expect.soft(text.stderr).toContain("Pass --experimental pypi to bundle from PyPI.");
		expect.soft(noticesIn(text.stderr)).toBe(0);
		expect.soft(text.requests).toEqual([]);
		expect.soft(json.exits).toEqual([[2, "ExperimentalNotEnabledError"]]);
		expect.soft(json.stdout).toBe("");
		expect.soft(failureOf(json.stderr)).toMatchObject({
			ok: false,
			error: { code: "experimental_not_enabled", context: { features: ["pypi"] } },
			warnings: [],
		});
		expect.soft(json.requests).toEqual([]);
	});

	it.each(routes)("warns once by default for %s and keeps stdout clean", async (_, argv) => {
		const args = [...(await argv()), "--dry-run"];
		const text = await runAsTyped(bundleCommand, args);
		const json = await runAsTyped(bundleCommand, [...args, "--json"]);
		expect(text.exits).toEqual([]);
		expect(text.stderr).toContain("warning: " + NOTICE);
		expect(noticesIn(text.stderr)).toBe(1);
		expect(text.stdout).toBe("");
		expect(json.stderr).toBe("");
		expect(JSON.parse(json.stdout)).toMatchObject({
			experimental: [],
			warnings: expect.arrayContaining([NOTICE]),
		});
		expect(noticesIn(json.stdout)).toBe(1);
	});

	it.each(routes)("bundles %s without warning after approval", async (_, argv) => {
		const args = [...EXPERIMENTAL_PYPI, ...(await argv()), "--dry-run"];
		const text = await runAsTyped(bundleCommand, args);
		const quiet = await runAsTyped(bundleCommand, [...args, "--quiet"]);
		const json = await runAsTyped(bundleCommand, [...args, "--json"]);
		const document = JSON.parse(json.stdout);

		expect.soft(text.exits).toEqual([]);
		expect.soft(text.requests).toContain(`${DEFAULT_INDEX}demo/`);
		expect.soft(noticesIn(text.stderr)).toBe(0);
		expect.soft(text.stderr).not.toContain(NOTICE);
		expect.soft(noticesIn(text.stdout)).toBe(0);
		expect.soft(noticesIn(quiet.stderr)).toBe(0);
		expect.soft(json.exits).toEqual([]);
		expect.soft(json.stderr).toBe("");
		expect.soft(document.experimental).toEqual(["pypi"]);
		expect
			.soft(document.warnings.filter((warning: string) => warning === NOTICE))
			.toHaveLength(0);
	});

	it.each([
		{ flags: [], expected: [] },
		{ flags: ["--log-level", "all"], expected: ["PyPI support is experimental."] },
	])(
		"keeps the approved PyPI receipt notice only in verbose written JSON ($flags)",
		async ({ flags, expected }) => {
			const result = await runAsTyped(bundleCommand, [
				...EXPERIMENTAL_PYPI,
				"ms",
				"pypi:demo==1.0",
				"--out",
				join(dir, "out"),
				"--json",
				...flags,
			]);
			expect(result.stderr).toBe("");
			expect(result.exits).toEqual([]);
			const document = JSON.parse(result.stdout);
			expect(document.outcome).toBe("written");
			expect(
				document.warnings.filter((line: string) =>
					line.includes("PyPI support is experimental."),
				),
			).toEqual(expected);
		},
	);

	it("puts the notice in a written --json run's warnings, and nothing on stderr", async () => {
		const { stdout, stderr, exits } = await runAsTyped(bundleCommand, [
			"ms",
			"pypi:demo==1.0",
			"--out",
			join(dir, "out"),
			"--json",
		]);

		expect.soft(exits).toEqual([]);
		expect.soft(stderr).toBe("");
		expect.soft(noticesIn(JSON.stringify(JSON.parse(stdout).warnings))).toBe(1);
	});

	it("leaves the notice out of a failed --json run's document", async () => {
		const { stderr, exits } = await run(bundleCommand, [
			"pypi:demo==1.0",
			"missing",
			"--json",
			"--dry-run",
		]);

		expect.soft(exits).toEqual([[1, "PackageNotFoundError"]]);
		expect.soft(failureOf(stderr).warnings).toEqual([]);
	});

	it.each([
		[[], []],
		[EXPERIMENTAL_PYPI, ["pypi"]],
	])("skips every requirement without a notice with %j", async (flags, experimental) => {
		const raw = "backport==1.0; python_version < '3.10'";
		const file = await write("requirements.txt", `${raw}\n`);
		const args = [...flags, "-e", "pypi", "--file", file, "--python", "3.12", "--dry-run"];
		const text = await runAsTyped(bundleCommand, args);
		const json = await runAsTyped(bundleCommand, [...args, "--json"]);

		expect.soft(text.exits).toEqual([]);
		expect.soft(text.requests).toEqual([]);
		expect.soft(text.stdout).toBe("");
		expect.soft(text.stderr).toContain(`${raw} applies in none`);
		expect.soft(text.stderr).not.toContain(NOTICE);
		expect.soft(text.stderr).not.toContain("--experimental");
		expect.soft(json.exits).toEqual([]);
		expect.soft(json.requests).toEqual([]);
		expect.soft(json.stderr).toBe("");
		expect(JSON.parse(json.stdout)).toMatchObject({
			roots: [],
			skippedSpecs: [{ ecosystem: "pypi", raw, reason: "no-environment" }],
			experimental,
			warnings: [],
		});
	});

	it("needs no flag for an npm spec under --ecosystem pypi", async () => {
		const { stderr, exits } = await runAsTyped(bundleCommand, [
			"-e",
			"pypi",
			"npm:ms",
			"--dry-run",
		]);

		expect.soft(exits).toEqual([]);
		expect.soft(noticesIn(stderr)).toBe(0);
	});

	it.each([
		[[], []],
		[EXPERIMENTAL_PYPI, ["pypi"]],
	])(
		"prints an npm run with %j as before, and lists %j in --json",
		async (flags, experimental) => {
			const text = await runAsTyped(bundleCommand, [...flags, "ms", "--dry-run"]);
			const json = await runAsTyped(bundleCommand, [...flags, "ms", "--dry-run", "--json"]);
			const lines = text.stderr.split("\n").map((line) => line.trim());

			expect.soft(noticesIn(text.printed)).toBe(0);
			expect.soft(lines).toContain("packall ms@latest");
			expect.soft(json.stderr).toBe("");
			expect.soft(JSON.parse(json.stdout)).toMatchObject({ experimental, warnings: [] });
		},
	);

	it("echoes the flag in the command that reproduces the run, which runs as printed", async () => {
		const first = await run(bundleCommand, ["-e", "pypi", "demo==1.0", "--dry-run"]);
		const echoed = "packall --experimental pypi --ecosystem pypi demo==1.0";
		const again = await runAsTyped(bundleCommand, [...echoed.split(" ").slice(1), "--dry-run"]);

		expect.soft(first.stderr.split("\n").map((line) => line.trim())).toContain(echoed);
		expect.soft(again.exits).toEqual([]);
		expect.soft(again.requests).toEqual(first.requests);
	});

	it("warns on a name that is not experimental, and goes on", async () => {
		const warning = "--experimental pypy enables nothing. Experimental in this version: pypi.";
		const text = await runAsTyped(bundleCommand, ["--experimental", "pypy", "ms", "--dry-run"]);
		const json = await runAsTyped(bundleCommand, [
			"--experimental",
			"pypi,pypy",
			"pypi:demo==1.0",
			"--dry-run",
			"--json",
		]);
		const document = JSON.parse(json.stdout);

		expect.soft(text.exits).toEqual([]);
		expect.soft(text.stderr).toContain(`warning: ${warning}`);
		expect.soft(json.exits).toEqual([]);
		expect.soft(json.stderr).toBe("");
		expect.soft(document.experimental).toEqual(["pypi"]);
		expect.soft(document.warnings).toContain(warning);
	});

	it.each([false, true])(
		"masks whole URLs in experimental diagnostics (strict: %s)",
		async (strict) => {
			const args = [
				"--experimental",
				"pypy  pypy",
				"--experimental",
				"https://USER_MARK:PASS_MARK@example.invalid/?key=QUERY_MARK,COMMA_MARK SPACE_MARK#FRAGMENT_MARK, pypi",
				...(strict ? ["--experimental-strict"] : []),
				"ms",
				"--dry-run",
			];
			const text = await runAsTyped(bundleCommand, args);
			const json = await runAsTyped(bundleCommand, [...args, "--json"]);
			for (const result of [text, json]) {
				expect.soft(result.printed).not.toContain("_MARK");
				expect.soft(result.printed).toContain("<redacted>");
				expect.soft(result.printed).toContain("pypy");
				expect.soft(result.exits).toEqual(strict ? [[2, "UnknownExperimentalError"]] : []);
			}
			expect(strict ? json.stdout : json.stderr).toBe("");
			const document = strict ? failureOf(json.stderr) : JSON.parse(json.stdout);
			expect(document).toMatchObject(
				strict ? { error: { code: "invalid_value" } } : { experimental: ["pypi"] },
			);
		},
	);

	it("refuses a name that is not experimental under --experimental-strict, before any request", async () => {
		const args = ["--experimental", "pypy", "--experimental-strict", "ms", "--dry-run"];
		const text = await runAsTyped(bundleCommand, args);
		const json = await runAsTyped(bundleCommand, [...args, "--json"]);

		expect.soft(text.exits).toEqual([[2, "UnknownExperimentalError"]]);
		expect.soft(text.stderr).toContain("Unrecognised --experimental value(s): pypy");
		expect.soft(text.requests).toEqual([]);
		expect.soft(failureOf(json.stderr)).toMatchObject({
			error: { code: "invalid_value", context: { flag: "--experimental" } },
		});
		expect.soft(json.requests).toEqual([]);
	});

	it("names the flag where it suggests packall for a PyPI file", async () => {
		const file = await write("requirements.txt", "demo==1.0\n");
		const { stderr, exits } = await runAsTyped(bundleCommand, ["--file", file]);

		expect.soft(exits).toEqual([[2, "InputError"]]);
		// A path that needs quoting, such as a Windows temporary one, is named in prose.
		expect
			.soft(stderr)
			.toMatch(
				/packall --experimental pypi -e pypi --file |packall with --experimental pypi, --ecosystem pypi/,
			);
	});

	it("lists the flags in packall's help, and in neither fixed command's", async () => {
		const packall = await runAsTyped(bundleCommand, ["--help"]);

		expect.soft(packall.stdout).toContain("--experimental");
		expect.soft(packall.stdout).toContain("Experimental in this version: pypi");
		expect.soft(packall.stdout).toContain("--experimental-strict");
		const fixed = await Promise.all(
			[npmbCommand, pypibCommand].map((command) => runAsTyped(command, ["--help"])),
		);
		for (const help of fixed) {
			expect.soft(help.stdout).not.toContain("--experimental");
		}
	});
});

describe("pypib, which is experimental", () => {
	it("says so once in text, and in the document under --json", async () => {
		const text = await run(pypibCommand, ["demo==1.0", "--dry-run"]);
		const json = await run(pypibCommand, ["demo==1.0", "--dry-run", "--json"]);
		const document = JSON.parse(json.stdout);

		expect.soft(text.exits).toEqual([]);
		expect.soft(noticesIn(text.stderr)).toBe(1);
		expect.soft(noticesIn(text.stdout)).toBe(0);
		expect.soft(json.stderr).toBe("");
		expect.soft(document.warnings).toEqual([NOTICE]);
		expect.soft(document.experimental).toEqual([]);
	});

	it("takes no --experimental", async () => {
		const { stdout, stderr, failed } = await run(pypibCommand, [
			"--experimental",
			"pypi",
			"demo==1.0",
			"--json",
		]);

		expect.soft(failed).toBe(true);
		expect.soft(stdout).toBe("");
		expect.soft(failureOf(stderr)).toMatchObject({ error: { code: "unknown_flag" } });
	});

	it("prints a packall command that enables PyPI, which runs as printed", async () => {
		const pypib = await run(pypibCommand, ["demo==1.0", "--dry-run"]);
		const echoed = "packall --experimental pypi --ecosystem pypi demo==1.0";
		const packall = await runAsTyped(bundleCommand, [
			...echoed.split(" ").slice(1),
			"--dry-run",
		]);

		expect.soft(pypib.stderr.split("\n").map((line) => line.trim())).toContain(echoed);
		expect.soft(packall.exits).toEqual([]);
		expect.soft(packall.requests).toEqual(pypib.requests);
	});

	it("leaves npmb as it was", async () => {
		const { printed, exits } = await run(npmbCommand, ["ms", "--dry-run"]);

		expect.soft(exits).toEqual([]);
		expect.soft(noticesIn(printed)).toBe(0);
		expect.soft(printed).not.toContain("--experimental");
	});
});

describe("host routing and configuration", () => {
	const write = async (name: string, data: string) => {
		const file = join(dir, name);
		await writeFile(file, data);
		return file;
	};
	it.each([
		["pack", "plugin"],
		["--spec=plugin"],
		["--", "plugin"],
		["pack", "config"],
		["--spec=config"],
		["--", "config"],
	])("keeps packages named after commands reachable with %j", async (...args) => {
		const result = await runAsTyped(
			bundleCommand,
			args[0] === "pack" ? [...args, "--dry-run"] : ["--dry-run", ...args],
		);
		expect(result.requests).toContain(RC + args.at(-1)?.replace("--spec=", ""));
	});
	it("prints only the stock schema without reading configuration or opening registries", async () => {
		await write("packall.config.json", "{");
		const result = await runAsTyped(bundleCommand, ["config", "schema"]);
		const host = Host.make({
			default: bundleCommandInput.default,
			toolVersion: bundleCommandInput.toolVersion,
			plugins: bundleCommandInput.ecosystems.map(({ id, plugin }) => [id, plugin] as const),
		});
		expect(result.stderr).toBe("");
		expect(result.configLoads).toBe(0);
		expect(result.requests).toEqual([]);
		expect(JSON.parse(result.stdout)).toEqual(host.configSchema());
		expect(host.configSchema()).toMatchObject({
			properties: {
				experimentalPolicy: { default: "warn" },
				plugins: {
					properties: {
						npm: { properties: { optional: { default: true } } },
						pypi: {
							properties: { python: { type: "array", items: { type: "string" } } },
						},
					},
				},
			},
		});
	});
	it("creates a pinned starter, checks files and prints run overrides without opening npm", async () => {
		const file = join(dir, "team.json");
		const init = await runAsTyped(bundleCommand, ["config", "init", file]);
		expect(init.exits).toEqual([]);
		expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
			$schema: `https://packall.vercel.app/schemas/${bundleCommandInput.toolVersion}/config.json`,
		});
		await write("team.json", JSON.stringify({ prod: true, plugins: { npm: { peer: false } } }));
		const args = ["--config", file];
		const print = await runAsTyped(bundleCommand, ["config", "print", ...args]);
		const validate = await runAsTyped(bundleCommand, ["config", "validate", ...args]);
		const inspect = await runAsTyped(bundleCommand, [
			"--print-config",
			...args,
			"--no-prod",
			"--retries",
			"0",
		]);
		expect(JSON.parse(print.stdout)).toEqual({
			harness: { prod: true },
			plugins: { npm: { peer: false } },
			layers: [{ kind: "explicit", path: file }],
			sources: {
				harness: { prod: { kind: "explicit", path: file } },
				plugins: { npm: { peer: { kind: "explicit", path: file } } },
			},
		});
		expect(JSON.parse(inspect.stdout)).toMatchObject({
			harness: { prod: false, retries: 0, experimentalPolicy: "warn" },
			sources: {
				harness: { prod: { kind: "cli" }, experimentalPolicy: { kind: "default" } },
			},
		});
		for (const result of [init, print, validate, inspect]) {
			expect(result.requests).toEqual([]);
			expect(result.configLoads).toBe(0);
			expect(result.failed).toBe(false);
			expect(result.exits).toEqual([]);
		}
		await write("team.json", '{"plugins":{"missing":{}}}');
		const invalid = await runAsTyped(bundleCommand, ["config", "validate", ...args, "--json"]);
		expect(invalid.exits).toEqual([[2, "ConfigError"]]);
		expect(invalid.stdout).toBe("");
		expect(JSON.parse(invalid.stderr).error.message).toContain("plugins.missing");
	});
	it.each([
		"./catalog.json#/$defs/packall",
		"./catalog.json#/$defs/@packall~1cli",
		"./catalog.json#/$defs/acme%20config",
		"./schema.json#",
		"./schema.json#packall",
	])(
		"preserves the local schema reference %s through print, save, reload and init",
		async ($schema) => {
			const file = await write("team.json", JSON.stringify({ $schema, prod: false }));
			const target = join(dir, "copy.json");
			const print = await runAsTyped(bundleCommand, ["config", "print", "--config", file]);
			expect.soft(JSON.parse(print.stdout).$schema).toBe($schema);
			const save = await runAsTyped(bundleCommand, [
				"ms",
				"--config",
				file,
				"--save-config",
				target,
				"--out",
				join(dir, "out"),
			]);
			expect(save.exits).toEqual([]);
			expect
				.soft(JSON.parse(await readFile(target, "utf8")))
				.toEqual({ $schema, prod: false });
			const reload = await runAsTyped(bundleCommand, ["--config", target, "--print-config"]);
			expect.soft(JSON.parse(reload.stdout).$schema).toBe($schema);
			const init = await runAsTyped(bundleCommand, [
				"config",
				"init",
				join(dir, "starter.json"),
				"--schema",
				$schema,
			]);
			expect(init.exits).toEqual([]);
			expect(JSON.parse(await readFile(join(dir, "starter.json"), "utf8"))).toEqual({
				$schema,
			});
		},
	);
	it.each([
		"./offline.json?token=private",
		"./offline.json#token=private",
		"./offline.json#/$defs/token%3Dprivate",
		"./offline.json#/$defs/%3Ftoken%3Dprivate",
		"./offline.json#/$defs/private%xx",
		"./offline.json#/$defs/https%3A%2F%2Fuser%3Aprivate%40example.org",
		"https://example.org/schema.json#private",
		"//example.org/schema.json#private",
		"https://user:private@example.org/schema.json",
	])(
		"keeps sensitive schema references out of configuration and diagnostics (%s)",
		async (schema) => {
			const target = join(dir, "new.json");
			const init = await runAsTyped(bundleCommand, [
				"config",
				"init",
				target,
				"--schema",
				schema,
			]);
			expect(init.exits).toEqual([[2, "InputError"]]);
			expect(init.stderr).not.toContain("private");
			expect(await readdir(dir)).toEqual([]);
			const file = await write("team.json", JSON.stringify({ $schema: schema }));
			const print = await runAsTyped(bundleCommand, ["config", "print", "--config", file]);
			expect(print.stdout).not.toContain("private");
			const save = await runAsTyped(bundleCommand, [
				"ms",
				"--config",
				file,
				"--save-config",
				target,
				"--out",
				join(dir, "out"),
			]);
			expect(save.exits).toEqual([]);
			expect(await readFile(target, "utf8")).not.toContain("private");
		},
	);
	it("prints, saves and reloads a scoped npmrc path without treating the Windows drive as a URL", async () => {
		const npmrc = join(dir, "@scope", "project", ".npmrc");
		const file = await write(
			"team.json",
			JSON.stringify({ plugins: { npm: { npmrc: "@scope/project/.npmrc" } } }),
		);
		const target = join(dir, "@scope", "copy", "project.json");
		const print = await runAsTyped(bundleCommand, ["config", "print", "--config", file]);
		expect.soft(JSON.parse(print.stdout).plugins.npm.npmrc).toBe(npmrc);
		const save = await runAsTyped(bundleCommand, [
			"ms",
			"--config",
			file,
			"--save-config",
			target,
			"--out",
			join(dir, "out"),
		]);
		expect(save.exits).toEqual([]);
		expect
			.soft(JSON.parse(await readFile(target, "utf8")))
			.toMatchObject({ plugins: { npm: { npmrc: "../project/.npmrc" } } });
		const fresh = await runAsTyped(bundleCommand, ["--config", target, "--print-config"]);
		expect(JSON.parse(fresh.stdout)).toMatchObject({
			plugins: { npm: { npmrc } },
			sources: { plugins: { npm: { npmrc: { kind: "explicit", path: target } } } },
		});
	});
	it.each(["plain", "@scope"])(
		"preserves an npmrc path under %s on a network share",
		async (segment) => {
			const npmrc = `//fileserver/engineering/work/${segment}/project/.npmrc`;
			const file = await write("team.json", JSON.stringify({ plugins: { npm: { npmrc } } }));
			const target = join(dir, "copy", "project.json");
			const print = await runAsTyped(bundleCommand, ["config", "print", "--config", file]);
			expect.soft(JSON.parse(print.stdout).plugins.npm.npmrc).toBe(resolve(npmrc));
			const save = await runAsTyped(bundleCommand, [
				"ms",
				"--config",
				file,
				"--save-config",
				target,
				"--out",
				join(dir, "out"),
			]);
			expect(save.exits).toEqual([]);
			const saved = JSON.parse(await readFile(target, "utf8"));
			expect
				.soft(resolve(dirname(target), saved.plugins?.npm?.npmrc ?? ""))
				.toBe(resolve(npmrc));
			const fresh = await runAsTyped(bundleCommand, ["--config", target, "--print-config"]);
			expect(JSON.parse(fresh.stdout).plugins.npm.npmrc).toBe(resolve(npmrc));
		},
	);
	it.each([
		"https://user:private@example.org/.npmrc",
		"//user:private@fileserver/engineering/.npmrc",
		"//fileserver/engineering/https://user:private@example.org/.npmrc",
		"//fileserver/engineering/:_authToken=private",
	])(
		"redacts credentials embedded in path settings and omits them from saves (%s)",
		async (npmrc) => {
			const file = await write(
				"team.json",
				JSON.stringify({
					plugins: { npm: { npmrc } },
				}),
			);
			const target = join(dir, "copy.json");
			const print = await runAsTyped(bundleCommand, ["config", "print", "--config", file]);
			expect(print.stdout).not.toContain("private");
			expect(JSON.parse(print.stdout).plugins.npm.npmrc).toBe("<redacted>");
			const save = await runAsTyped(bundleCommand, [
				"ms",
				"--config",
				file,
				"--save-config",
				target,
				"--out",
				join(dir, "out"),
			]);
			expect(save.exits).toEqual([]);
			expect(JSON.parse(await readFile(target, "utf8"))).toEqual({
				$schema: bundleCommandInput.schemaUri,
			});
		},
	);
	it("saves explicit false, zero, empty arrays and exact approvals without transient switches", async () => {
		const file = await write(
			"team.json",
			JSON.stringify({
				$schema: "./offline.json",
				prod: true,
				experimentalPolicy: "deny",
				experimental: ["*"],
				plugins: { npm: { npmrc: "settings/.npmrc", registries: [], peer: true } },
			}),
		);
		const target = join(dir, "copy", "project.json");
		const result = await runAsTyped(bundleCommand, [
			"ms",
			"--config",
			file,
			"--save-config",
			target,
			"--out",
			join(dir, "out"),
			"--no-prod",
			"--no-peer",
			"--retries",
			"0",
			"--experimental",
			"pypi,npm:*",
			"--force",
			"--yes",
			"--json",
		]);
		expect(result.exits).toEqual([]);
		expect(JSON.parse(await readFile(target, "utf8"))).toEqual({
			$schema: "./offline.json",
			prod: false,
			retries: 0,
			experimentalPolicy: "deny",
			experimental: ["pypi", "npm:*"],
			plugins: { npm: { npmrc: "../settings/.npmrc", registries: [], peer: false } },
		});
		const fresh = await runAsTyped(bundleCommand, ["--config", target, "--print-config"]);
		expect(JSON.parse(fresh.stdout)).toMatchObject({
			harness: { prod: false, retries: 0, experimental: ["pypi", "npm:*"] },
			plugins: { npm: { npmrc: join(dir, "settings", ".npmrc"), peer: false } },
		});
	});
	it("never turns a warning into an approval or writes on failure or dry run", async () => {
		const target = join(dir, "saved.json");
		const args = ["--no-config", "--save-config", target, "--out", join(dir, "out")];
		const failed = await runAsTyped(bundleCommand, ["missing", ...args]);
		expect(failed.exits).toHaveLength(1);
		const preview = await runAsTyped(bundleCommand, ["ms", ...args, "--dry-run"]);
		expect(preview.exits).toEqual([]);
		expect(await readdir(dir)).toEqual([]);
		const result = await runAsTyped(bundleCommand, ["pypi:demo", ...args]);
		expect(result.exits).toEqual([]);
		expect(result.stderr).toContain("experimental");
		expect(JSON.parse(await readFile(target, "utf8"))).toEqual({
			$schema: bundleCommandInput.schemaUri,
		});
	});
	it("refuses ambiguous implicit init but permits a separate explicit file", async () => {
		await mkdir(join(dir, ".packall"));
		const alternate = await write(".packall/config.json", "{}");
		const init = (args: string[]) =>
			runAsTyped(bundleCommand, ["config", "init", ...args], undefined, dir);
		const result = await init([]);
		expect(result.exits[0]?.[0]).toBe(2);
		expect(result.stderr).toContain(".packall");
		expect(await readdir(dir)).toEqual([".packall"]);
		const explicit = await init(["--config", "team.json"]);
		expect(explicit.exits).toEqual([]);
		expect(await readFile(alternate, "utf8")).toBe("{}");
		expect(JSON.parse(await readFile(join(dir, "team.json"), "utf8"))).toEqual({
			$schema: bundleCommandInput.schemaUri,
		});
	});
	it("describes the init destination and overwrite limits in its help", async () => {
		const result = await runAsTyped(bundleCommand, ["config", "init", "--help"]);
		expect(result.printed).toContain("--config");
		expect(result.printed).toContain("Destination");
		expect(result.printed).not.toMatch(
			/--force|Read only this configuration file|writing a bundle/,
		);
	});
	it("rejects invalid file platforms before registry access and accepts plugin tags", async () => {
		const file = await write("team.json", JSON.stringify({ platform: ["nonsense"] }));
		const args = ["--config", file];
		const validate = await runAsTyped(bundleCommand, ["config", "validate", ...args, "--json"]);
		expect(JSON.parse(validate.stderr).error.message).toContain("team.json");
		const bundle = await runAsTyped(bundleCommand, ["ms", "--dry-run", ...args]);
		for (const result of [validate, bundle]) {
			expect(result.exits[0]?.[0]).toBe(2);
			expect(result.stderr).toContain("platform");
			expect(result.stdout).toBe("");
			expect(result.requests).toEqual([]);
			expect(result.configLoads).toBe(0);
		}
		await write(
			"team.json",
			JSON.stringify({ platform: ["linux-x64", "manylinux_2_28_x86_64"] }),
		);
		const valid = await runAsTyped(bundleCommand, ["config", "validate", ...args]);
		expect(valid.exits).toEqual([]);
		expect(valid.requests).toEqual([]);
		expect(valid.configLoads).toBe(0);
	});
	it.each(["out", "out/sub"])(
		"refuses a save at or above the new output directory %s",
		async (out) => {
			const result = await runAsTyped(bundleCommand, [
				"ms",
				"--out",
				join(dir, out),
				"--save-config",
				join(dir, "out"),
			]);
			expect(result.exits).toEqual([[2, "InputError"]]);
			expect(result.stderr).toContain("--save-config");
			expect(result.requests.some((url) => url.endsWith(".tgz"))).toBe(false);
			expect(await readdir(dir)).toEqual([]);
		},
	);
	it.each(["existing", "new"])(
		"protects the %s config behind a directory alias before downloading",
		async (kind) => {
			const real = join(dir, "real");
			const alias = join(dir, "alias");
			await mkdir(real);
			await symlink(real, alias, "junction");
			const existing = kind === "existing";
			const entry = existing ? "bundle-manifest.json" : "ms/nested/team.json";
			const target = join(alias, entry);
			if (existing) await writeFile(join(real, entry), "original");
			const result = await runAsTyped(
				bundleCommand,
				[
					"ms",
					"--layout",
					"dir",
					"--out",
					real,
					"--force",
					"--no-config",
					"--save-config",
					target,
				],
				[key("enter")],
			);
			expect.soft(result.prompts.includes("Keep")).toBe(existing);
			const contents = existing ? await readFile(target, "utf8") : undefined;
			expect.soft(contents).toBe(existing ? "original" : undefined);
			expect.soft(result.exits).toEqual([[2, "InputError"]]);
			expect.soft(result.stderr).toContain("--save-config");
			expect.soft(result.requests.some((url) => url.endsWith(".tgz"))).toBe(false);
			expect.soft(await readdir(real)).toEqual(existing ? [entry] : []);
		},
	);
	it.each(["alias", "distinct"])(
		"checks nested payload identity when realPath preserves each directory spelling (%s)",
		async (kind) => {
			const out = join(dir, "out");
			const alternate = join(dir, "alternate");
			const nested = join("x", "-", "x-1.0.0.tgz");
			const target = join(alternate, nested);
			const payload = join(out, nested);
			const original = Buffer.from('{"prod":false}\n');
			await mkdir(dirname(payload), { recursive: true });
			await writeFile(payload, original);
			const alias = kind === "alias";
			if (alias) await symlink(out, alternate, "junction");
			else {
				await mkdir(dirname(target), { recursive: true });
				await writeFile(target, original);
			}
			const kept = await stat(target, { bigint: true });
			expect(kept.nlink).toBe(1n);
			expect(kept.ino === (await stat(payload, { bigint: true })).ino).toBe(alias);
			// Model a volume that exposes one directory under two canonical paths.
			const volume = Layer.effect(
				FileSystem.FileSystem,
				Effect.map(FileSystem.FileSystem, (fs) =>
					FileSystem.FileSystem.of({
						...fs,
						realPath: (path) =>
							path.startsWith(alternate) ? Effect.succeed(path) : fs.realPath(path),
					}),
				),
			).pipe(Layer.provide(NodeFileSystem.layer));
			const result = await runAsTyped(
				bundleCommand,
				[
					"x",
					"--layout",
					"dir",
					"--out",
					out,
					"--force",
					"--no-config",
					"--no-verify",
					"--save-config",
					target,
				],
				[key("enter")],
				dir,
				volume,
			);
			expect(result.prompts).toContain("Keep");
			expect.soft((await readFile(target)).equals(original)).toBe(true);
			expect.soft(result.exits).toEqual(alias ? [[2, "InputError"]] : []);
			expect.soft(result.requests.some((url) => url.endsWith(".tgz"))).toBe(!alias);
			expect((await readFile(payload)).equals(original)).toBe(alias);
		},
	);
	it.each(["short name", "hard link", "distinct file"])(
		"checks the planned archive's identity before writing over a %s",
		async (kind) => {
			const out = join(dir, "out");
			await mkdir(out);
			const target = join(out, "longconfiguration.tgz");
			const original = Buffer.from('{"prod":false}\n');
			await writeFile(target, original);
			const name = kind === "short name" ? "LONGCO~1" : "archive";
			const archive = join(out, name + ".tgz");
			const distinct = kind === "distinct file";
			// Volumes without short names still exercise the same-file check.
			if (distinct) await writeFile(archive, original);
			else if (!existsSync(archive)) await link(target, archive);
			const configInfo = await stat(target, { bigint: true });
			const archiveInfo = await stat(archive, { bigint: true });
			expect(configInfo.ino === archiveInfo.ino).toBe(!distinct);
			const result = await runAsTyped(
				bundleCommand,
				[
					"ms",
					"--layout",
					"single",
					"--archive-name",
					name,
					"--out",
					out,
					"--no-config",
					"--force",
					"--no-verify",
					"--save-config",
					target,
				],
				[key("enter")],
			);
			expect(result.prompts).toContain("Keep");
			expect.soft((await readFile(target)).equals(original)).toBe(true);
			expect.soft(result.exits).toEqual(distinct ? [] : [[2, "InputError"]]);
			expect.soft(result.stderr.includes("--save-config")).toBe(!distinct);
			expect.soft(result.requests.some((url) => url.endsWith(".tgz"))).toBe(distinct);
			expect((await readFile(archive)).equals(original)).toBe(!distinct);
		},
	);
	it("refuses a save over a planned bundle even with --force", async () => {
		const target = join(dir, "bundle-manifest.json");
		const result = await runAsTyped(bundleCommand, [
			"ms",
			"--out",
			dir,
			"--layout",
			"dir",
			"--force",
			"--save-config",
			target,
		]);
		expect(result.exits).toEqual([[2, "InputError"]]);
		expect(result.stderr).toContain("--save-config");
		expect(await readdir(dir)).toEqual([]);
	});
	it.each(["init", "save"])(
		"guards %s separately from bundle overwrite consent",
		async (operation) => {
			const file = await write("keep.json", "original");
			const command =
				operation === "init"
					? ["config", "init", file]
					: [
							"ms",
							"--no-config",
							"--out",
							join(dir, "out"),
							"--save-config",
							file,
							"--force",
						];
			const refused = await runAsTyped(
				bundleCommand,
				[...command, "--yes"],
				[key("down"), key("enter")],
			);
			expect(refused.exits).toHaveLength(1);
			expect(refused.prompts).toBe("");
			expect(refused.requests).toEqual([]);
			const kept = await runAsTyped(bundleCommand, command, [key("enter")]);
			expect(kept.prompts).toContain("Keep");
			expect(kept.exits).toEqual([]);
			const cancelled = await runAsTyped(bundleCommand, command, []);
			expect(cancelled.interrupted).toBe(true);
			expect(await readFile(file, "utf8")).toBe("original");
			const replaced = await runAsTyped(bundleCommand, command, [key("down"), key("enter")]);
			expect(replaced.exits).toEqual([]);
			expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
				$schema: bundleCommandInput.schemaUri,
			});
			expect((await readdir(dir)).toSorted()).toEqual(
				operation === "init" ? ["keep.json"] : ["keep.json", "out"],
			);
		},
	);
	it("shows static plugin information and suggests registered names on failure", async () => {
		const list = await runAsTyped(bundleCommand, ["plugin", "list", "--json"]);
		const show = await runAsTyped(bundleCommand, ["plugin", "show", "pypi", "--json"]);
		const unknown = await runAsTyped(bundleCommand, ["plugin", "show", "missing", "--json"]);
		for (const result of [list, show, unknown]) {
			expect(result.requests).toEqual([]);
			expect(result.configLoads).toBe(0);
		}
		expect(JSON.parse(list.stdout)).toMatchObject([{ name: "npm" }, { name: "pypi" }]);
		expect(JSON.parse(show.stdout)).toMatchObject({
			name: "pypi",
			experimental: true,
			examples: expect.arrayContaining(["pypi:requests==2.32.3"]),
		});
		expect(unknown.stdout).toBe("");
		expect(unknown.exits).toEqual([[2, "InputError"]]);
		expect(failureOf(unknown.stderr).error.message).toContain("npm or pypi");
	});
	it.each([
		["--registry", RC, "--npm:registry", MIRROR],
		["--no-peer", "--npm:peer"],
		["-e", "pypi", "--python", "3.12", "--pypi:python", "3.11"],
		["--python", "3.12"],
	])("rejects ambiguous or misplaced aliases with %j", async (...args) => {
		const result = await runAsTyped(bundleCommand, ["ms", ...args, "--dry-run"]);
		expect(result.exits).toEqual([[2, "InputError"]]);
		expect(result.stderr).toMatch(/--(?:npm|pypi):/);
		expect(result.configLoads).toBe(0);
	});
	it("loads explicit config, honors false and zero, and replaces lists in flag order", async () => {
		const config = await write(
			"chosen.json",
			JSON.stringify({
				prod: true,
				experimentalPolicy: "deny",
				plugins: { npm: { registries: ["https://unused.example/"] } },
			}),
		);
		const manifest = await write(
			"package.json",
			JSON.stringify({ devDependencies: { ms: "*" } }),
		);
		const result = await runAsTyped(bundleCommand, [
			"--config",
			config,
			"--no-prod",
			"--retries",
			"0",
			"--npm:file",
			manifest,
			"--npm:lockfile",
			"off",
			"--npm:registry",
			MIRROR,
			"--npm:registry",
			RC,
			"--dry-run",
		]);
		expect(result.exits).toEqual([]);
		expect(result.requests).toEqual([MIRROR + "ms"]);
		expect(result.stderr).toContain("is never asked");
		const denied = await runAsTyped(bundleCommand, [
			"--config",
			config,
			"pypi:demo",
			"--dry-run",
		]);
		expect(denied.exits).toEqual([[2, "ExperimentalNotEnabledError"]]);
		const conflict = await runAsTyped(bundleCommand, [
			"--config",
			config,
			"--no-config",
			"ms",
			"--json",
		]);
		expect(conflict.exits).toEqual([[2, "ConfigError"]]);
		expect(conflict.requests).toEqual([]);
	});
	it("publishes all application flags in the order the command lists them", async () => {
		const { stdout } = await runAsTyped(bundleCommand, ["--help"]);
		const globals = new Set(["help", "version", "wizard", "completions", "log-level"]);
		const names = Array.from(stdout.matchAll(/^  --([\w:-]+)/gm), (match) => match[1] ?? "");
		expect(names.filter((name) => !globals.has(name))).toEqual(
			flagDescriptors.map((flag) => flag.name),
		);
	});
	const replay = async (args: string[]) => {
		// The receipt deliberately withholds a command for shell-specific backslashes.
		const portable = args.map((arg) => arg.replaceAll("\\", "/"));
		const preview = await runAsTyped(bundleCommand, [...portable, "--dry-run"]);
		expect(preview.exits).toEqual([]);
		const line = preview.stderr.match(/^    packall (.+)$/m)?.[1];
		if (!line) throw new Error(preview.stderr);
		const words = Array.from(
			line.matchAll(/"([^"]+)"|(\S+)/gu),
			(match) => match[1] ?? match[2] ?? "",
		);
		const again = await runAsTyped(bundleCommand, [...words, "--dry-run"]);
		expect(again.exits).toEqual([]);
		expect(again.requests).toEqual(preview.requests);
		return { line, preview, again };
	};
	it("keeps production selection when a secondary manifest is the only input", async () => {
		const manifest = await write(
			"package.json",
			JSON.stringify({ dependencies: { ms: "*" }, devDependencies: { missing: "*" } }),
		);
		const { line, preview } = await replay([
			"-e",
			"pypi",
			"--npm:file",
			manifest,
			"--npm:lockfile",
			"off",
			"--prod",
		]);
		expect(line).toContain("--prod");
		expect(preview.requests.join(" ")).not.toContain("missing");
	});
	it("replays an explicit selector that replaces a file approval", async () => {
		const config = await write("team.json", JSON.stringify({ experimental: ["pypi"] }));
		const { line, preview, again } = await replay([
			"--config",
			config,
			"--experimental",
			"typo",
			"pypi:demo==1.0",
		]);
		expect(line).toContain("--experimental typo");
		for (const result of [preview, again]) {
			expect(result.stderr).toContain("--experimental typo enables nothing");
			expect(noticesIn(result.stderr)).toBe(1);
		}
	});
	it("replays a selector overriding a retired approval even when no gate is used", async () => {
		const config = await write("team.json", JSON.stringify({ experimental: ["retired"] }));
		const { line } = await replay([
			"ms",
			"--config",
			config,
			"--experimental",
			"pypi",
			"--experimental-strict",
		]);
		expect(line).toContain("--experimental pypi");
		expect(line).toContain("--experimental-strict");
	});
	it("replays the flags that tune the run and its output", async () => {
		const flags = [
			"--save-config ./saved.json",
			"--layout-threshold 5",
			"--timeout 10000",
			"--retries 0",
			"--concurrency 4",
			"--print-absolute-path",
			"--quiet",
			"--interactive",
			"--non-interactive",
			"--accessible",
			"--no-color",
			"--yes",
		];
		const { line, again } = await replay(["ms", ...flags.flatMap((flag) => flag.split(" "))]);
		for (const flag of flags) expect.soft(line).toContain(flag);
		expect(again.stderr).toContain(line);
	});
	it("repeats the same flags in the packall line beside a fixed command's", async () => {
		const { stderr } = await runAsTyped(npmbCommand, ["ms", "--timeout", "30000", "--dry-run"]);
		expect.soft(stderr).toMatch(/^    npmb ms@latest --timeout 30000$/m);
		expect.soft(stderr).toMatch(/^    packall --ecosystem npm ms@latest --timeout 30000$/m);
	});
	it.each(["per-spec", "single", "flat", "dir"])(
		"repeats an explicit --layout %s once, with its threshold",
		async (layout) => {
			const flags = ["--layout", layout, "--layout-threshold", "1"];
			const { line, again } = await replay(["ms", ...flags]);
			expect.soft(line.match(/--layout /g)).toHaveLength(1);
			expect.soft(line).toContain(`--layout ${layout}`);
			expect.soft(line).toContain("--layout-threshold 1");
			expect.soft(again.stderr).toContain(line);
		},
	);
	it.each([
		["--concurrency", "10"],
		["--timeout", "10000"],
		["--retries", "3"],
		["--layout-threshold", "20"],
		["--platform-threshold", "250"],
	])("repeats %s %s, although it is the default", async (flag, value) => {
		const { line } = await replay(["ms", flag, value]);
		expect(line).toBe(`ms@latest ${flag} ${value}`);
	});
	it("leaves out flags the run was not given", async () => {
		const { line } = await replay(["ms"]);
		expect(line).toBe("ms@latest");
	});
	it("withholds a replacement command for a masked selector", async () => {
		const result = await runAsTyped(bundleCommand, [
			"--experimental",
			"https://example.invalid/?key=PRIVATE",
			"pypi:demo==1.0",
			"--concurrency",
			"10",
			"--dry-run",
		]);
		expect(result.stderr).toContain("Re-run your original command");
		expect(result.stderr).not.toContain("PRIVATE");
		expect(result.stderr).not.toMatch(/^    packall /m);
	});
	it("matches aliases in force-spec while keeping the output canonical", async () => {
		const [npm, pypi] = bundleCommandInput.ecosystems;
		const command = makeBundleCommand({
			...bundleCommandInput,
			ecosystems: [npm, { ...pypi, aliases: ["py"] }],
		});
		const out = join(dir, "out");
		const args = ["py:demo==1.0", "--out", out, "--layout", "per-spec"];
		const archive = join(out, "pypi+demo==1.0.tgz");
		const first = await runAsTyped(command, args);
		expect(first.exits).toEqual([]);
		await writeFile(archive, "before");
		const replaced = await runAsTyped(command, [
			...args,
			"--no-force",
			"--force-spec",
			"ms,py:demo",
		]);
		expect(replaced.exits).toEqual([]);
		expect(await readFile(archive, "utf8")).not.toBe("before");
	});
	it("names the secondary PyPI index flag in file warnings and the qualified sdist switch in help", async () => {
		const path = await write(
			"requirements.txt",
			"--index-url https://mirror.example/simple/\ndemo==1.0\n",
		);
		const { stderr } = await runAsTyped(bundleCommand, ["--pypi:file", path, "--dry-run"]);
		expect.soft(stderr).toContain("--pypi:registry names the index");
		const { stdout } = await runAsTyped(bundleCommand, ["--help"]);
		expect(stdout).not.toContain("--no-sdist");
	});
	it("keeps an explicit warning policy over a config that denies experimental packages", async () => {
		const config = await write("deny.json", JSON.stringify({ experimentalPolicy: "deny" }));
		const { line, again } = await replay([
			"--config",
			config,
			"--experimental-policy",
			"warn",
			"pypi:demo==1.0",
		]);
		expect(line).toContain("--experimental-policy warn");
		expect(noticesIn(again.stderr)).toBe(1);
	});
	it("keeps secondary lock choices in the fallback for a path requiring shell-specific quoting", async () => {
		await mkdir(join(dir, "dir%"));
		const project = await write(
			"dir%/pyproject.toml",
			'[project]\nname = "root"\nversion = "1.0"\ndependencies = ["demo"]\n',
		);
		const args = ["--pypi:file", project, "--dry-run"];
		const fresh = await runAsTyped(bundleCommand, args);
		expect(fresh.exits).toEqual([]);
		expect(fresh.stderr).toContain("shell-specific quoting");
		expect(fresh.stderr).toContain("Use --pypi:lockfile off");
		await write(
			"dir%/pylock.toml",
			'lock-version = "1.0"\ncreated-by = "test"\n[[packages]]\nname = "demo"\nversion = "1.0"\n',
		);
		const pinned = await runAsTyped(bundleCommand, args);
		expect(pinned.exits).toEqual([]);
		expect(pinned.stderr).toContain("Pass the reported lockfile with --pypi:lockfile.");
		expect(pinned.stderr).not.toContain("Use --pypi:lockfile off");
	});
	it.each(["pypi:*", "*"])(
		"keeps %s before a masked URL without displaying the query",
		async (selector) => {
			const result = await runAsTyped(bundleCommand, [
				"--experimental",
				selector + ",https://example.invalid?query=SECRET",
				"--experimental-policy",
				"deny",
				"pypi:demo",
				"--dry-run",
			]);
			expect(result.exits).toEqual([]);
			expect(result.stderr).toContain("<redacted>");
			expect(result.stderr).not.toContain("SECRET");
			expect(result.stderr).not.toContain(NOTICE);
		},
	);
	it("combines npm and PyPI locks under their own registry and selection rules", async () => {
		const npm = await write(
			"package.json",
			JSON.stringify({ dependencies: { ms: "*" }, devDependencies: { missing: "*" } }),
		);
		const lock = await write(
			"package-lock.json",
			JSON.stringify({
				name: "root",
				lockfileVersion: 3,
				packages: {
					"": { dependencies: { ms: "*" }, devDependencies: { missing: "*" } },
					"node_modules/ms": { version: "1.0.0" },
					"node_modules/missing": { version: "1.0.0", dev: true },
				},
			}),
		);
		const py = await write(
			"pyproject.toml",
			'[project]\nname = "root"\nversion = "1.0"\ndependencies = ["demo"]\n',
		);
		const pins = await write(
			"pylock.toml",
			'lock-version = "1.0"\ncreated-by = "test"\n[[packages]]\nname = "demo"\nversion = "1.0"\n',
		);
		const args = [
			"--npm:file",
			npm,
			"--npm:lockfile",
			lock,
			"--pypi:file",
			py,
			"--pypi:lockfile",
			pins,
			"--prod",
			"--npm:registry",
			MIRROR,
			"--pypi:registry",
			INDEX,
			"--dry-run",
		];
		const result = await runAsTyped(bundleCommand, args);
		expect(result.exits).toEqual([]);
		expect(result.requests).toContain(MIRROR + "ms");
		expect(result.requests).toContain(INDEX + "demo/");
		expect(result.requests.join(" ")).not.toContain("missing");
		expect(count(result.stderr, "pinned by")).toBe(2);
		const extra = await runAsTyped(bundleCommand, [...args, "fresh@^1"]);
		expect(extra.exits).toEqual([]);
		expect(count(extra.stderr, "resolved fresh")).toBe(1);
		expect(extra.stderr).toContain("1 spec resolved fresh, outside the lockfiles");
		expect(extra.stderr.lastIndexOf("pinned by")).toBeLessThan(
			extra.stderr.indexOf("resolved fresh"),
		);
		expect(noticesIn(result.stderr)).toBe(1);
		const denied = await runAsTyped(bundleCommand, [...args, "--experimental-policy", "deny"]);
		expect(denied.exits).toEqual([[2, "ExperimentalNotEnabledError"]]);
		expect(denied.configLoads).toBe(0);
		expect(denied.requests).toEqual([]);
	});
	it("leaves a skipped secondary file outside deny policy and backend acquisition", async () => {
		const file = await write("requirements.txt", "backport==1.0; python_version < '3.10'\n");
		const result = await runAsTyped(bundleCommand, [
			"ms",
			"--pypi:file",
			file,
			"--pypi:python",
			"3.12",
			"--experimental-policy",
			"deny",
			"--dry-run",
			"--json",
		]);
		expect(result.exits).toEqual([]);
		expect(result.requests).toEqual([RC + "ms"]);
		expect(result.stdout).toContain("backport");
		expect(result.stdout).not.toContain(NOTICE);
	});
	it("retains requirements hashes alongside npm roots", async () => {
		const bad = await write(
			"requirements.txt",
			"demo==1.0 --hash=sha256:" + "0".repeat(64) + "\n",
		);
		const result = await runAsTyped(bundleCommand, [
			"ms",
			"--pypi:file",
			bad,
			"--out",
			dir,
			"--json",
		]);
		expect(result.stdout).toBe("");
		expect(result.exits[0]?.[0]).toBe(1);
		expect(result.stderr).toMatch(/hash|integrity/i);
		expect(result.requests).toContain(RC + "ms");
	});
	it("reuses registries across an interactive replan and reports each warning once", async () => {
		const [npm, pypi] = bundleCommandInput.ecosystems;
		const seen: string[][] = [];
		const guarded = makeBundleCommand({
			...bundleCommandInput,
			ecosystems: [
				{
					...npm,
					prepare: (request: Parameters<typeof npm.prepare>[0]) => {
						seen.push(Object.keys(request.options));
						return npm.prepare(request);
					},
				},
				pypi,
			],
		});
		const result = await runAsTyped(
			guarded,
			[
				"--pypi:python",
				"3.12",
				"native",
				"pypi:demo==1.0",
				"--interactive",
				"--layout",
				"dir",
				"--out",
				join(dir, "out"),
				"--npm:registry",
				RC,
				"--npm:registry",
				MIRROR,
			],
			[key("down"), key("down"), key("space"), key("enter"), key("enter")],
		);
		expect(result.prompts).toContain("Bundle which?");
		expect(seen.length).toBeGreaterThanOrEqual(3);
		for (const names of seen) expect(names).toEqual(["npm"]);
		expect(result.exits).toEqual([]);
		expect(result.interrupted).toBe(false);
		expect(result.configLoads).toBe(1);
		expect(result.requests.filter((request) => request === RC + "native")).toHaveLength(1);
		expect(
			result.requests.filter((request) => request === DEFAULT_INDEX + "demo/"),
		).toHaveLength(1);
		expect(noticesIn(result.stderr)).toBe(1);
		expect(count(result.stderr, "is never asked")).toBe(1);
	});
	it("does not turn two selectors separated by a tab into an approval", async () => {
		const result = await runAsTyped(bundleCommand, [
			"pypi:demo",
			"--experimental",
			"py\tpi",
			"--experimental-policy",
			"deny",
			"--dry-run",
		]);
		expect(result.exits).toEqual([[2, "ExperimentalNotEnabledError"]]);
		expect(result.requests).toEqual([]);
	});
	it("refuses an overflowing timeout in a file before registry access", async () => {
		const config = await write(
			"overflow.json",
			JSON.stringify({ requestTimeoutMs: 2147483648 }),
		);
		const result = await runAsTyped(bundleCommand, ["ms", "--config", config, "--dry-run"]);
		expect(result.exits).toEqual([[2, "ConfigError"]]);
		expect(result.stderr).toContain("requestTimeoutMs");
		expect(result.requests).toEqual([]);
	});
	it("names the secondary interpreter flag in a requires-python fallback", async () => {
		const path = await write(
			"pyproject.toml",
			'[project]\nname = "root"\nversion = "1.0"\nrequires-python = ">=4"\ndependencies = ["demo"]\n',
		);
		const result = await runAsTyped(bundleCommand, ["--pypi:file", path, "--dry-run"]);
		expect(result.exits).toEqual([]);
		expect(count(result.stderr, "Pass --pypi:python to name the interpreters.")).toBe(1);
		expect(result.stderr).not.toContain("Pass --python");
	});
	it("qualifies a secondary Yarn refusal before lock selection", async () => {
		const path = await write("package.json", JSON.stringify({ dependencies: { ms: "*" } }));
		const lock = await write("yarn.lock", "# yarn lockfile v1\n");
		const args = ["-e", "pypi", "--npm:file", path, "--npm:lockfile", lock, "--dry-run"];
		const text = await runAsTyped(bundleCommand, args);
		const json = await runAsTyped(bundleCommand, [...args, "--json"]);
		expect(failureOf(json.stderr)).toMatchObject({ ok: false });
		for (const { stderr } of [text, json])
			expect(stderr).toContain(
				"Point --npm:file at the package.json instead, or pass --npm:lockfile off.",
			);
	});
	it("qualifies the remedy for a secondary incomplete npm lock in text and JSON", async () => {
		const path = await write(
			"package.json",
			JSON.stringify({ dependencies: { ms: "*", extra: "*" } }),
		);
		const lock = await write(
			"package-lock.json",
			JSON.stringify({
				name: "root",
				lockfileVersion: 3,
				packages: {
					"": { dependencies: { ms: "*" } },
					"node_modules/ms": { version: "1.0.0" },
				},
			}),
		);
		const args = ["-e", "pypi", "--npm:file", path, "--npm:lockfile", lock, "--dry-run"];
		const text = await runAsTyped(bundleCommand, args);
		const json = await runAsTyped(bundleCommand, [...args, "--json"]);
		expect(failureOf(json.stderr)).toMatchObject({
			error: { code: "lockfile_incomplete" },
		});
		for (const { stderr } of [text, json]) {
			expect(stderr).toContain("pass --npm:lockfile off");
			expect(stderr).not.toContain("pass --lockfile off");
		}
	});
	it("qualifies secondary lockfile and interpreter hints", async () => {
		const project = await write(
			"pyproject.toml",
			'[project]\nname = "root"\nversion = "1.0"\ndependencies = ["demo"]\n',
		);
		await write("uv.lock", "");
		await write("pylock.toml", "");
		const args = ["--pypi:file", project, "--dry-run"];
		const choose = await runAsTyped(bundleCommand, args);
		expect(choose.stderr).toContain("--pypi:lockfile");
		const fresh = await runAsTyped(bundleCommand, [...args, "--pypi:lockfile", "off"]);
		expect(fresh.exits).toEqual([]);
		expect(fresh.stderr).toContain("--pypi:python names them");
	});
	it("acknowledges overlapping explicit and wildcard selectors once", async () => {
		const result = await runAsTyped(bundleCommand, [
			"pack",
			"pypi:demo==1.0",
			"--experimental",
			"pypi:*",
			"--experimental",
			"*",
			"--experimental",
			"pypi",
			"--experimental-policy",
			"deny",
			"--json",
			"--dry-run",
		]);
		expect(result.stderr).toBe("");
		expect(JSON.parse(result.stdout)).toMatchObject({ experimental: ["pypi"], warnings: [] });
	});
});
