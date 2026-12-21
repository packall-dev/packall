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
function succeed() {
	spawn.mockImplementation((_command, args) => {
		const child = processStub();
		queueMicrotask(() => {
			if (args.includes("-c")) child.stdout.end("/José/python\n");
			child.emit("close", 0);
		});
		return child;
	});
}
it("downloads the pins from a requirements file with pip", async () => {
	succeed();
	await Effect.runPromise(prepare("pip", () => {}));
	expect(written).toHaveBeenCalledWith("/work/requirements.in", "demo==1");
	expect(spawn.mock.calls).toEqual([
		[
			"python",
			expect.arrayContaining(["download", "--dest", "wheels", "-r", "requirements.in"]),
			expect.anything(),
		],
	]);
	expect(spawn.mock.calls[0]?.[1]).not.toContain("demo==1");
});
it("passes the UTF-8 interpreter path to uv and downloads only its hashed pins", async () => {
	succeed();
	await Effect.runPromise(prepare("uv", () => {}));
	expect(spawn.mock.calls).toEqual([
		["python", ["-I", "-X", "utf8", "-c", expect.any(String)], expect.anything()],
		[
			"uv",
			expect.arrayContaining(["compile", "--python", "/José/python", "--generate-hashes"]),
			expect.anything(),
		],
		[
			"python",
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
it.each(["python", "uv"])("explains missing %s without leaking diagnostics", async (command) => {
	const warn = vi.fn<(message: string) => void>();
	spawn.mockImplementation((name) => {
		const child = processStub();
		queueMicrotask(() => {
			if (name === command) child.emit("error", new Error("private"));
			child.emit("close", name === command ? 1 : 0);
		});
		return child;
	});
	await expect(Effect.runPromise(prepare("uv", warn))).rejects.toThrow(command + " failed");
	expect(warn).toHaveBeenCalledWith(expect.stringContaining(command));
	expect(JSON.stringify(warn.mock.calls)).not.toContain("private");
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
