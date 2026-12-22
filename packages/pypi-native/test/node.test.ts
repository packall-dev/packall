import type * as ChildProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { afterEach, expect, it, vi } from "vitest";

import { ManagerRunner } from "../src/index.js";
import { layerManagerRunner } from "../src/node/index.js";

const { spawn, spawnSync, written } = vi.hoisted(() => ({
	spawn: vi.fn<(command: string, args: string[]) => EventEmitter>(),
	spawnSync: vi.fn<() => { status: number }>(),
	written: vi.fn<(path: string, data: string) => void>(),
}));
vi.mock("node:child_process", async (original) => ({
	...(await original<typeof ChildProcess>()),
	spawn,
	spawnSync,
}));
afterEach(() => {
	vi.restoreAllMocks();
	vi.resetAllMocks();
});
function processStub() {
	return Object.assign(new EventEmitter(), {
		stdout: new PassThrough(),
		stderr: new PassThrough(),
		pid: 12345,
		exitCode: null,
		signalCode: null,
	});
}
function prepare(tool: "pip" | "uv", warn: (message: string) => void) {
	return ManagerRunner.use((runner) =>
		runner.prepare({ tool, workspace: "/work", specs: ["demo==1"], warn }),
	).pipe(
		Effect.provide(
			Layer.mergeAll(
				layerManagerRunner,
				Path.layer,
				FileSystem.layerNoop({
					writeFileString: (path, data) => Effect.sync(() => written(path, data)),
				}),
			),
		),
	);
}
const missing = Object.assign(new Error("private"), { code: "ENOENT" });
/** Every command succeeds, apart from those in `failures`. */
function respond(failures: Record<string, Error | string> = {}) {
	spawn.mockImplementation((command, args) => {
		const child = processStub();
		const failure = failures[command];
		queueMicrotask(() => {
			if (failure instanceof Error) child.emit("error", failure);
			else if (failure) child.stderr.write(failure);
			else if (args.includes("-c")) child.stdout.write("/José/python\n");
			child.emit("close", failure ? 1 : 0);
		});
		return child;
	});
}
const probe = ["-I", "-X", "utf8", "-c", expect.any(String)];
it("downloads the pins from a requirements file with pip", async () => {
	respond();
	await Effect.runPromise(prepare("pip", () => {}));
	expect(written).toHaveBeenCalledWith("/work/requirements.in", "demo==1");
	expect(spawn.mock.calls).toEqual([
		["python", probe, expect.anything()],
		[
			"/José/python",
			expect.arrayContaining(["download", "--dest", "wheels", "-r", "requirements.in"]),
			expect.anything(),
		],
	]);
	expect(spawn.mock.calls[1]?.[1]).not.toContain("demo==1");
});
it("passes the UTF-8 interpreter path to uv and downloads only its hashed pins", async () => {
	respond();
	await Effect.runPromise(prepare("uv", () => {}));
	expect(spawn.mock.calls).toEqual([
		["python", probe, expect.anything()],
		[
			"uv",
			expect.arrayContaining(["compile", "--python", "/José/python", "--generate-hashes"]),
			expect.anything(),
		],
		[
			"/José/python",
			expect.arrayContaining([
				"download",
				"--dest",
				"wheels",
				"--no-deps",
				"--require-hashes",
				"--only-binary=:all:",
			]),
			expect.anything(),
		],
	]);
});
it("uses python3 when there is no python", async () => {
	respond({ python: missing });
	const warn = vi.fn<(message: string) => void>();
	await Effect.runPromise(prepare("pip", warn));
	expect(spawn.mock.calls.map(([command]) => command)).toEqual([
		"python",
		"python3",
		"/José/python",
	]);
	expect(warn).not.toHaveBeenCalled();
});
it.each([
	["python", { python: missing, python3: missing }, "Put python or python3 on PATH"],
	["uv", { uv: missing }, "Put uv on PATH"],
])("explains missing %s without leaking diagnostics", async (_command, failures, hint) => {
	respond(failures);
	const warn = vi.fn<(message: string) => void>();
	await expect(Effect.runPromise(prepare("uv", warn))).rejects.toThrow(/failed/);
	expect(warn.mock.calls).toEqual([[expect.stringContaining(hint)]]);
});
it.each([
	["python", { "/José/python": "\u001B[31mERROR: No match\u001B[0m\r\n\n" }],
	["uv", { uv: "ERROR: No match\n" }],
])("reports the error output when %s fails", async (command, failures) => {
	respond(failures);
	const warn = vi.fn<(message: string) => void>();
	await expect(Effect.runPromise(prepare("uv", warn))).rejects.toThrow(/failed/);
	expect(warn.mock.calls).toEqual([
		[expect.stringContaining(command + " failed")],
		["ERROR: No match"],
	]);
});
it("stops the process tree and waits for close even after a child error", async () => {
	const controller = new AbortController();
	const child = processStub();
	spawn.mockReturnValueOnce(child);
	spawnSync.mockReturnValue({ status: 0 });
	const kill = vi.spyOn(process, "kill").mockReturnValue(true);
	const released = vi.fn<() => void>();
	const result = Effect.runPromise(
		prepare("pip", () => {}).pipe(Effect.ensuring(Effect.sync(released))),
		{ signal: controller.signal },
	);
	await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce());
	controller.abort();
	child.emit("error", new Error("aborted"));
	await setImmediate();
	expect(released).not.toHaveBeenCalled();
	child.emit("close", null);
	await expect(result).rejects.toThrow(/interrupt/i);
	expect(released).toHaveBeenCalledOnce();
	const stopped =
		process.platform === "win32" ? spawnSync.mock.calls[0]?.at(1) : kill.mock.calls[0];
	expect(stopped).toEqual(
		process.platform === "win32" ? ["/pid", "12345", "/t", "/f"] : [-12345, "SIGKILL"],
	);
});
