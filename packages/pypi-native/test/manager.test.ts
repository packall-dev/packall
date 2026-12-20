import type * as ChildProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";

import { NodeCrypto, NodeFileSystem, NodePath } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Layout } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { pypiNativePlugin } from "../src/node/index.js";
import { run } from "../src/node/run.js";

const spawn = vi.hoisted(() =>
	vi.fn<(command: string, args: string[], options: { signal: AbortSignal }) => EventEmitter>(),
);
vi.mock("node:child_process", async (original) => ({
	...(await original<typeof ChildProcess>()),
	spawn,
}));
vi.mock("../src/node/run.js", { spy: true });
const manager = vi.mocked(run);
const host = Host.make({
	default: "pypi-native",
	toolVersion: "test",
	experimentalPolicy: "deny",
	plugins: [["pypi-native", pypiNativePlugin, { experimental: true }]],
});
const storage = Layer.mergeAll(
	NodeFileSystem.layer,
	NodePath.layer,
	NodeCrypto.layerDigest,
	layerArchiver,
);
const spec = "markdown-it-py==3.0.0";
let dir: string;
beforeEach(async () => {
	manager.mockReset();
	dir = await mkdtemp(join(tmpdir(), "python-test-"));
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

function checkCleanup() {
	for (const [, , cwd] of manager.mock.calls) expect(existsSync(cwd)).toBe(false);
}

function bundle(tool: string, overrides: Partial<Host.BundleRequest> = {}) {
	return host
		.bundle({
			specs: [`pypi-native:${spec}`],
			outDir: join(dir, "bundle"),
			report: "files",
			layout: Layout.Dir,
			experimental: ["pypi-native"],
			options: { "pypi-native": { tool } },
			...overrides,
		})
		.pipe(Effect.provide(storage));
}

it("prevents unapproved, unsupported and non-pin requests before spawning", async () => {
	for (const request of [
		bundle("pip", { experimental: [] }),
		bundle("other"),
		bundle("uv", { specs: ["a==1\n-r file"] }),
		bundle("pip", { dryRun: true }),
	]) {
		// oxlint-disable-next-line no-await-in-loop -- Each attempt targets the same output.
		await expect(Effect.runPromise(request)).rejects.toMatchObject({ _tag: "BundleError" });
	}
	expect(manager).not.toHaveBeenCalled();
});

it.each(["pip", "uv"])("stages the complete %s wheelhouse through the host", async (tool) => {
	manager.mockImplementation(async (command, args, cwd) => {
		if (command === "uv") return "";
		if (!args.includes("download")) return "/José/python";
		const wheels = join(cwd, "wheels");
		await mkdir(wheels);
		await writeFile(join(wheels, "root.whl"), "root");
		await writeFile(join(wheels, "dependency.whl"), "transitive");
		return "";
	});
	const report = await Effect.runPromise(bundle(tool));
	expect(report.files.map((file) => file.path)).toEqual([
		"wheels/dependency.whl",
		"wheels/root.whl",
	]);
	expect(await readFile(join(dir, "bundle", "wheels", "dependency.whl"), "utf8")).toBe(
		"transitive",
	);
	const calls = manager.mock.calls.map(([command, args]) => [command, ...args]);
	expect(calls.at(-1)).toEqual(
		expect.arrayContaining(["python", "pip", "download", "--only-binary=:all:"]),
	);
	const expected =
		tool === "uv"
			? [
					["python", "-X", "utf8", "-c"],
					["uv", "compile", "--generate-hashes", "--python", "/José/python"],
					["--no-deps", "--require-hashes", "requirements.txt"],
				]
			: [[spec]];
	expect(calls).toEqual(expected.map((args) => expect.arrayContaining(args)));
	checkCleanup();
});

it.each(["python", "uv"])(
	"reports missing %s without leaking child diagnostics",
	async (command) => {
		if (command === "uv") manager.mockResolvedValueOnce("/python");
		manager.mockRejectedValue(new Error("private"));
		const events: Host.BundleEvent[] = [];
		await expect(
			Effect.runPromise(bundle("uv", { onEvent: (event) => events.push(event) })),
		).rejects.toMatchObject({ _tag: "BundleError" });
		expect(events).toContainEqual(
			expect.objectContaining({ kind: "warning", message: expect.stringContaining(command) }),
		);
		expect(JSON.stringify(events)).not.toContain("private");
		checkCleanup();
	},
);

it("keeps the workspace until the aborted child closes after its error", async () => {
	const controller = new AbortController();
	const child = Object.assign(new EventEmitter(), { stdout: new PassThrough() });

	spawn.mockImplementationOnce((_command, _args, options) => {
		options.signal.addEventListener("abort", () => child.emit("error", new Error("aborted")));

		return child;
	});
	const result = Effect.runPromise(bundle("pip"), { signal: controller.signal });

	await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce());
	controller.abort();
	await setImmediate();
	expect(manager.mock.settledResults).toEqual([{ type: "incomplete", value: undefined }]);
	for (const [, , cwd] of manager.mock.calls) expect(existsSync(cwd)).toBe(true);
	child.emit("close", null);
	await expect(result).rejects.toThrow(/interrupt/i);
	checkCleanup();
});
