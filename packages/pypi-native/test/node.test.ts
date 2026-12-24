import type * as ChildProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { setImmediate } from "node:timers/promises";
import { inspect } from "node:util";

import { afterEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { vi } from "vitest";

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

it.effect("downloads the pins from a requirements file with pip", () =>
	Effect.gen(function* () {
		respond();
		yield* prepare("pip", () => {});
		expect.soft(written).toHaveBeenCalledWith("/work/requirements.in", "demo==1");
		expect.soft(spawn.mock.calls).toEqual([
			["python", probe, expect.anything()],
			[
				"/José/python",
				expect.arrayContaining([
					"download",
					"--only-binary=:all:",
					"--dest",
					"wheels",
					"-r",
					"requirements.in",
				]),
				expect.anything(),
			],
		]);
		expect.soft(spawn.mock.calls[1]?.[1]).not.toContain("demo==1");
	}),
);

it.effect("passes the UTF-8 interpreter path to uv and downloads only its hashed pins", () =>
	Effect.gen(function* () {
		respond();
		yield* prepare("uv", () => {});
		expect(spawn.mock.calls).toEqual([
			["python", probe, expect.anything()],
			[
				"uv",
				expect.arrayContaining([
					"compile",
					"--python",
					"/José/python",
					"--only-binary",
					":all:",
					"--generate-hashes",
				]),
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
	}),
);

it.effect.each(["pip", "uv"] as const)("runs pip in UTF-8 mode for %s", (tool) =>
	Effect.gen(function* () {
		respond();
		yield* prepare(tool, () => {});
		expect(spawn.mock.calls.at(-1)?.[1].slice(0, 5)).toEqual(["-I", "-X", "utf8", "-m", "pip"]);
	}),
);

it.effect("uses python3 when there is no python", () =>
	Effect.gen(function* () {
		respond({ python: missing });
		const warn = vi.fn<(message: string) => void>();
		yield* prepare("pip", warn);
		expect
			.soft(spawn.mock.calls.map(([command]) => command))
			.toEqual(["python", "python3", "/José/python"]);
		expect.soft(warn).not.toHaveBeenCalled();
	}),
);

it.effect.each([
	["python", { python: missing, python3: missing }, "Put python or python3 on PATH"],
	["uv", { uv: missing }, "Put uv on PATH"],
] as const)("explains missing %s without leaking diagnostics", ([_command, failures, hint]) =>
	Effect.gen(function* () {
		respond(failures);
		const warn = vi.fn<(message: string) => void>();
		const error = yield* Effect.flip(prepare("uv", warn));
		expect.soft(error.message).toMatch(/failed/);
		expect.soft(warn.mock.calls).toEqual([[expect.stringContaining(hint)]]);
	}),
);

it.effect.each([
	["pip", "/José/python", "python: No module named pip", "no pip outside user site-packages"],
	["pip", "/José/python", "Retry(total=0)\nERROR: No matching distribution found", "network"],
	["pip", "/José/python", "ERROR: ResolutionImpossible", "compatible set of wheels"],
	["pip", "/José/python", "Tunnel connection failed: 407 Denied", "network and proxy"],
	["pip", "/José/python", "ERROR: THESE PACKAGES DO NOT MATCH THE HASHES", "expected hash"],
	[
		"pip",
		"/José/python",
		"Retry(total=4) Tunnel connection failed: 503\nERROR: No matching distribution found",
		"compatible set of wheels",
	],
	["uv", "uv", "error: Request failed\n  cause: client error (Connect)", "network"],
	["uv", "uv", "error: No solution found when resolving", "compatible set of wheels"],
	["uv", "uv", "something else", "every dependency has a wheel"],
] as const)("explains a %s failure from %s reporting %j", ([manager, command, output, advice]) =>
	Effect.gen(function* () {
		respond({ [command]: output });
		const warn = vi.fn<(message: string) => void>();
		const error = yield* Effect.flip(prepare("uv", warn));
		expect.soft(error.message).toMatch(/failed/);
		expect
			.soft(warn.mock.calls)
			.toEqual([[expect.stringMatching(new RegExp(`^${manager} failed\\..*${advice}`))]]);
	}),
);

it.effect("blames the interpreter, not pip, when python exits with an error", () =>
	Effect.gen(function* () {
		respond({ python: "shim for synthuser:SYNTHPASS failed" });
		const warn = vi.fn<(message: string) => void>();
		const error = yield* Effect.flip(prepare("pip", warn));
		expect.soft(error.message).toBe("python failed");
		expect.soft(spawn).toHaveBeenCalledOnce();
		expect
			.soft(warn.mock.calls)
			.toEqual([[expect.stringMatching(/^Python could not start\./)]]);
		expect.soft(JSON.stringify(warn.mock.calls)).not.toMatch(/pip|wheel|synthuser|SYNTHPASS/);
	}),
);

const leaks = [
	["repeated by a proxy", "Tunnel connection failed: 407 Denied for synthuser:SYNTHPASS\n"],
	["split across lines", "Failed to parse: http://synthuser:FIRST/\nSYNTHPASS@127.0.0.1:9\n"],
	["beside a hash mismatch", "DO NOT MATCH THE HASHES\nhttp://synthuser:FIRST/\nSYNTHPASS@h\n"],
	["cut off from their URL", "http://synthuser:FIRST\n" + "SYNTHPASS\n".repeat(20)],
] as const;
it.effect.each(
	leaks.flatMap(([place, output]) => [
		{ place, output, manager: "uv", command: "uv" },
		{ place, output, manager: "pip", command: "/José/python" },
	]),
)("keeps credentials $place out of $manager diagnostics", ({ command, output }) =>
	Effect.gen(function* () {
		respond({ [command]: output });
		const warn = vi.fn<(message: string) => void>();
		const error = yield* Effect.flip(prepare("uv", warn));
		expect
			.soft(inspect(error, { depth: null, showHidden: true }))
			.not.toMatch(/synthuser|FIRST|SYNTHPASS/);
		expect.soft(warn).toHaveBeenCalledOnce();
		expect.soft(JSON.stringify(warn.mock.calls)).not.toMatch(/synthuser|FIRST|SYNTHPASS/);
	}),
);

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
