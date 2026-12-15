import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import type * as Terminal from "effect/Terminal";
import { describe, expect, it } from "vitest";

import { parseNpmrc, strictTls, TransportFailureVisibility } from "@packall/npm";
import { Npmrc } from "@packall/npm/command";
import { Transport } from "@packall/plugin";
import { SIMPLE_JSON } from "@packall/pypi";
import { pypibCommand } from "@packall/pypi/command";
import { bundleCommand } from "../src/commands.js";
import { key, streamsOf } from "./printed-by.js";

const RC = "https://rc.example/";
const MB = 1_000_000;

/** Each binary `app` reaches: its platform, the unpacked size its packument gives, and its tarball's length. */
const binaries = {
	"bin-linux": { os: "linux", cpu: "x64", unpacked: 400 * MB, length: 150 * MB },
	"bin-win": { os: "win32", cpu: "x64", unpacked: 300 * MB, length: 120 * MB },
} as const;

const tarballOf = (name: string) => `${RC}${name}/-/${name}-1.0.0.tgz`;

const npmPackument = (name: string) => {
	const binary = Object.entries(binaries).find(([each]) => each === name)?.[1];
	return Response.json({
		name,
		"dist-tags": { latest: "1.0.0" },
		versions: {
			"1.0.0": {
				name,
				version: "1.0.0",
				...(binary === undefined
					? { optionalDependencies: { "bin-linux": "1.0.0", "bin-win": "1.0.0" } }
					: { os: [binary.os], cpu: [binary.cpu] }),
				dist: {
					tarball: tarballOf(name),
					...(binary === undefined
						? {}
						: { unpackedSize: binary.unpacked, fileCount: 2 }),
				},
			},
		},
	});
};

const WHEELS = [
	"demo-1.0-cp312-cp312-manylinux_2_17_x86_64.whl",
	"demo-1.0-cp312-cp312-win_amd64.whl",
];

/**
 * `demo` 1.0 with two compiled wheels of 200 MB each, or `name` 1.0 with
 * `wheels`, whose sidecars name no dependency.
 */
const projectPage = (name = "demo", wheels: ReadonlyArray<string> = WHEELS) =>
	new Response(
		JSON.stringify({
			meta: { "api-version": "1.1" },
			name,
			files: wheels.map((filename) => ({
				filename,
				url: `https://files.example/${filename}`,
				hashes: {},
				size: 200 * MB,
				"core-metadata": true,
				"requires-python": ">=3.12",
			})),
		}),
		{ headers: { "content-type": SIMPLE_JSON } },
	);

/** Runs `argv`, answering a one-byte range on a binary's tarball with its length. */
const run = async (
	argv: ReadonlyArray<string>,
	command = bundleCommand,
	readsEveryHeader = true,
	keys?: ReadonlyArray<Terminal.UserInput>,
) => {
	const ranges: Array<string> = [];
	const client = HttpClient.make((request, url) => {
		const range = request.headers["range"];
		if (range !== undefined) ranges.push(`${url.pathname} ${range}`);
		const binary = Object.entries(binaries).find(([name]) => url.href === tarballOf(name))?.[1];
		const answer = url.href.endsWith("/demo/")
			? projectPage()
			: url.href.endsWith("/partial/")
				? projectPage("partial", [
						"partial-1.0-cp312-cp312-manylinux_2_17_x86_64.whl",
						"partial-1.0.tar.gz",
					])
				: url.href.endsWith("/winonly/")
					? projectPage("winonly", ["winonly-1.0-py3-none-win_amd64.whl"])
					: url.href.endsWith(".metadata")
						? new Response(
								`Metadata-Version: 2.1\nName: ${url.pathname.slice(1).split("-")[0]}\nVersion: 1.0\n`,
							)
						: binary !== undefined
							? new Response("x", {
									status: 206,
									headers: { "content-range": `bytes 0-0/${binary.length}` },
								})
							: npmPackument(url.pathname.slice(1));
		return Effect.succeed(HttpClientResponse.fromWeb(request, answer));
	});

	const streams = await streamsOf(
		command,
		argv,
		Layer.mergeAll(
			Layer.succeed(Npmrc)({
				load: () =>
					Effect.succeed({
						config: parseNpmrc(`registry=${RC}`, {}),
						sources: [],
						tls: strictTls,
						warnings: [],
					}),
			}),
			Layer.succeed(Transport)({
				layerFor: () => Layer.succeed(HttpClient.HttpClient)(client),
				canProbeRoot: false,
				readsEveryHeader,
				failureVisibility: TransportFailureVisibility.Detailed,
			}),
		),
		keys,
	);
	return { ...streams, ranges };
};

describe("the size threshold", () => {
	it("measures the binaries whose bounds cross it, and warns when nothing can be asked", async () => {
		const { printed, ranges } = await run(["app@1.0.0", "--dry-run", "--yes"]);
		expect
			.soft(ranges.toSorted())
			.toEqual([
				"/bin-linux/-/bin-linux-1.0.0.tgz bytes=0-0",
				"/bin-win/-/bin-win-1.0.0.tgz bytes=0-0",
			]);
		expect
			.soft(printed)
			.toContain(
				"warning: the bundle would hold 270 MB of platform-specific files for 2 platforms, " +
					"over the 250 MB --platform-threshold default. Keep only the platforms you need " +
					"with --platform, or pass --platform-threshold 0 to keep every platform without this warning.",
			);
	});

	it.each([
		["--platform names the platforms", ["--platform", "linux-x64"]],
		["--platform-threshold 0 removes it", ["--platform-threshold", "0"]],
		["a limit above the bundle is given", ["--platform-threshold", "300"]],
	])("says nothing when %s", async (_case, flags) => {
		const { printed } = await run(["app@1.0.0", "--dry-run", ...flags]);
		expect(printed).not.toContain("warning:");
	});

	it("refuses over a limit, naming the platforms that fit, and echoes the limit when it fits", async () => {
		const refused = await run([
			"app@1.0.0",
			"--dry-run",
			"--yes",
			"--platform-threshold",
			"130",
		]);
		expect
			.soft(refused.printed)
			.toContain(
				"Platform threshold: the bundle would hold 270 MB of platform-specific files for 2 platforms, " +
					"over the 130 MB that --platform-threshold allows. This one fits alone: win32-x64 (120 MB). " +
					"Narrow it with --platform, or raise --platform-threshold.",
			);
		const kept = await run(["app@1.0.0", "--dry-run", "--platform-threshold", "300"]);
		expect.soft(kept.printed).toContain("packall app@1.0.0 --platform-threshold 300");
	});

	it("reports what it measured in --json once it is exceeded", async () => {
		const { printed } = await run(["app@1.0.0", "--dry-run", "--json"]);
		const json = JSON.parse(printed.slice(printed.indexOf("{")));
		expect.soft(json.platformFiles).toEqual({
			bytes: 270 * MB,
			exact: true,
			complete: true,
			exactBytes: 270 * MB,
			bounded: [],
			unknown: 0,
			files: 2,
			threshold: { mb: 250, source: "default" },
			platforms: [
				{ platform: "linux-x64", bytes: 150 * MB, exact: true, complete: true },
				{ platform: "win32-x64", bytes: 120 * MB, exact: true, complete: true },
			],
		});
		expect.soft(json.warnings).toHaveLength(1);
	});

	it("qualifies secondary wheel remedies and keeps the shared platform flag", async () => {
		const args = [
			"pypi:partial==1.0",
			"--pypi:python",
			"3.12,3.14",
			"--no-pypi:sdist",
			"--dry-run",
		];
		const text = await run(args);
		const json = await run([...args, "--json"]);
		const { error } = JSON.parse(json.stderr);
		expect(error.code).toBe("files_missing");
		for (const message of [text.printed, error.message]) {
			expect(message).toContain(
				"with --pypi:python, or the platforms with --platform, or drop --no-pypi:sdist",
			);
			expect(message).not.toContain("--no-sdist");
		}
	});

	it("names --python beside --platform when the bundle holds PyPI's compiled wheels", async () => {
		const { printed } = await run(
			["demo==1.0", "--python", "3.12", "--dry-run", "--platform-threshold", "100"],
			pypibCommand,
		);
		expect(printed).toContain(
			"Narrow it with --platform, name fewer interpreters with --python, or raise --platform-threshold.",
		);
	});

	it("asks no size where a response's headers cannot be read, and counts each binary at its bound", async () => {
		const { printed, ranges } = await run(
			["app@1.0.0", "--dry-run", "--yes"],
			bundleCommand,
			false,
		);
		expect.soft(ranges).toEqual([]);
		expect.soft(printed).not.toContain("Measuring");
		expect.soft(printed).toContain("warning: the bundle would hold up to ");
	});

	it("refuses a negative threshold", async () => {
		const { printed, ranges } = await run([
			"app@1.0.0",
			"--dry-run",
			"--platform-threshold",
			"-5",
		]);
		expect.soft(printed).toContain("--platform-threshold takes an integer, 0 or more");
		expect.soft(ranges).toEqual([]);
	});

	describe("on a terminal that can ask", () => {
		it("marks the focused item without color and bundles the selected platform", async () => {
			const dir = await mkdtemp(join(tmpdir(), "packall-platform-"));
			try {
				const { printed, prompts } = await run(
					["app@1.0.0", "--out", dir, "--no-color"],
					bundleCommand,
					true,
					[key("down"), key("down"), key("space"), key("enter")],
				);
				const frames = prompts.split("Keep which platforms?").slice(1);
				expect.soft(frames[0]).toContain(">Select All");
				expect.soft(frames[1]).toContain(">Inverse Selection");
				expect.soft(frames[2]).toContain(">linux-x64");
				expect.soft(prompts).not.toMatch(/\[[\d;]*m/u);
				expect.soft(printed).toContain("bin-linux@1.0.0");
				expect.soft(printed).not.toContain("bin-win@1.0.0");
			} finally {
				await rm(dir, { recursive: true, force: true });
			}
		});

		it.each([{ flags: [] }, { flags: ["--accessible"] }])(
			"does not select every platform on EOF with $flags",
			async ({ flags }) => {
				const dir = await mkdtemp(join(tmpdir(), "packall-platform-"));
				try {
					const result = await run(
						["app@1.0.0", "--out", dir, ...flags],
						bundleCommand,
						true,
						[],
					);
					expect.soft(result.interrupted).toBe(true);
					expect.soft(result.prompts).toContain("Keep which platforms?");
					expect.soft(result.stdout).toBe("");
					expect.soft(await readdir(dir)).toEqual([]);
				} finally {
					await rm(dir, { recursive: true, force: true });
				}
			},
		);

		it.each([
			{ flags: [], keys: [key("down"), key("down"), key("space"), key("enter")] },
			{ flags: ["--accessible"], keys: [key("1"), key(","), key("1"), key("enter")] },
		])(
			"narrows to the platform chosen with $flags and bundles it without a warning",
			async ({ flags, keys }) => {
				const dir = await mkdtemp(join(tmpdir(), "packall-platform-"));
				try {
					const { printed, prompts } = await run(
						["app@1.0.0", "--out", dir, ...flags],
						bundleCommand,
						true,
						keys,
					);
					expect.soft(prompts).toContain("Keep which platforms?");
					expect.soft(printed).toContain("2 packages,");
					expect.soft(printed).not.toContain("warning: the bundle");
					expect.soft(printed).toContain("bin-linux@1.0.0");
				} finally {
					await rm(dir, { recursive: true, force: true });
				}
			},
		);

		it("says which of a file's requirements the platform chosen leaves out, and once that PyPI is experimental", async () => {
			const dir = await mkdtemp(join(tmpdir(), "packall-size-threshold-"));
			try {
				const file = join(dir, "requirements.txt");
				await writeFile(file, "demo==1.0\nwinonly==1.0; sys_platform == 'win32'\n");
				const { printed } = await run(
					["--file", file, "--python", "3.12", "--out", dir],
					pypibCommand,
					true,
					[key("down"), key("down"), key("space"), key("enter")],
				);

				expect.soft(printed).toContain("1 package,");
				expect
					.soft(printed)
					.toContain(
						"note: winonly==1.0; sys_platform == 'win32' applies in none of the environments the run resolves for — skipped",
					);
				// The answer re-plans the run, which says nothing twice.
				expect.soft(printed.split("PyPI support is experimental.")).toHaveLength(2);
			} finally {
				await rm(dir, { recursive: true, force: true });
			}
		});

		it("keeps every platform and warns without asking on a dry run", async () => {
			const { printed, prompts } = await run(
				["app@1.0.0", "--dry-run", "--interactive"],
				bundleCommand,
				true,
				[],
			);
			expect.soft(prompts).toBe("");
			expect.soft(printed).toContain("3 packages would be bundled");
			expect.soft(printed).not.toContain("--platform linux-x64");
			expect.soft(printed).toContain("warning: the bundle would hold 270 MB");
		});
	});
});
