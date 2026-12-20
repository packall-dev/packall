import type { ChildProcess } from "node:child_process";
import { spawn, spawnSync } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join } from "node:path";

import * as Effect from "effect/Effect";

import type { Manager, ManagerRunner } from "../manager.js";

const flags = {
	npm: ["install", "--package-lock-only", "--no-audit", "--no-fund"],
	pnpm: ["install", "--lockfile-only", "--no-frozen-lockfile"],
	bun: ["install", "--lockfile-only", "--save-text-lockfile"],
	upm: ["lock"],
};
const windows = process.platform === "win32";

function executable(path: string) {
	try {
		accessSync(path, constants.X_OK);
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

const suffixes = windows ? [".cmd", ".exe", ".bat"] : [""];
export const available = (manager: Manager) =>
	Effect.sync(() => {
		const dirs = process.env.PATH?.split(delimiter) ?? [];
		return dirs.some(
			(dir) => dir && suffixes.some((suffix) => executable(join(dir, manager + suffix))),
		);
	});

function stopWindows(pid: number, child: ChildProcess) {
	const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
	const result = spawnSync(taskkill, ["/pid", String(pid), "/t", "/f"], {
		windowsHide: true,
		stdio: "ignore",
	});
	if (result.status !== 0) child.kill();
}

function stopTree(child: ChildProcess) {
	const { pid } = child;
	if (!pid) return;
	if (windows) return stopWindows(pid, child);
	try {
		process.kill(-pid, "SIGKILL");
	} catch {
		child.kill("SIGKILL");
	}
}

type Options = Parameters<typeof ManagerRunner.Service.lock>[0];

export const lock = (options: Options) =>
	Effect.uninterruptible(
		Effect.tryPromise({
			try: () => run(options),
			catch: () =>
				new Error(
					"Could not run " +
						options.manager +
						". Check the manager version, arguments and registry access.",
				),
		}),
	);

function run({ manager, cwd, signal, args }: Options) {
	signal.throwIfAborted();
	// Windows shims require cmd.exe. Reject expansions and command separators before spawning.
	if (windows && args.some((arg) => /["%&|<>!^\r\n]/.test(arg)))
		throw new Error("Unsafe Windows argument");
	const command = [...flags[manager], ...args, "--ignore-scripts"];
	const [bin, ...argv] = windows
		? (["cmd.exe", "/d", "/v:off", "/c", manager, ...command] as const)
		: ([manager, ...command] as const);
	const child = spawn(bin, argv, {
		cwd,
		windowsHide: true,
		stdio: "ignore",
		detached: !windows,
	});
	return new Promise<void>((resolve, reject) => {
		const stop = () => stopTree(child);
		signal.addEventListener("abort", stop, { once: true });
		child.once("error", reject);
		child.once("close", (code) => {
			signal.removeEventListener("abort", stop);
			if (code === 0) resolve();
			else reject(new Error(`${manager} lock failed (${code})`));
		});
	});
}
