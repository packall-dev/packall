import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";

import type { Setting } from "@packall/plugin";
import type { nativeSettings } from "../index.js";

type Manager = Setting.Decoded<typeof nativeSettings>["manager"];

const flags = {
	npm: ["--no-audit", "--no-fund", "--install-strategy=hoisted"],
	pnpm: ["--config.node-linker=hoisted", "--no-frozen-lockfile"],
	bun: ["--linker", "hoisted"],
} satisfies Record<Manager, string[]>;

export const instructions = {
	npm: "npm install --offline --install-links --ignore-scripts --no-audit --no-fund",
	pnpm: "pnpm install --offline --config.node-linker=hoisted --ignore-scripts --no-frozen-lockfile",
	bun: "bun install --ignore-scripts --linker hoisted",
} satisfies Record<Manager, string>;

export function install(manager: Manager, cwd: string, signal: AbortSignal) {
	signal.throwIfAborted();
	const windows = process.platform === "win32";
	const args = ["install", "--ignore-scripts", ...flags[manager]];
	// Windows package managers ship .cmd shims. Only fixed command words reach cmd.exe.
	const child = spawn(
		windows ? "cmd.exe" : manager,
		windows ? ["/d", "/c", manager, ...args] : args,
		{
			cwd,
			windowsHide: true,
			stdio: "ignore",
			detached: !windows,
		},
	);
	return new Promise<void>((resolve, reject) => {
		const stop = () => {
			const { pid } = child;
			if (!pid) return;
			if (windows) {
				const taskkill = join(
					process.env.SystemRoot ?? "C:\\Windows",
					"System32",
					"taskkill.exe",
				);
				const result = spawnSync(taskkill, ["/pid", String(pid), "/t", "/f"], {
					windowsHide: true,
					stdio: "ignore",
				});
				if (result.status !== 0) child.kill();
			} else {
				try {
					process.kill(-pid, "SIGKILL");
				} catch {
					child.kill("SIGKILL");
				}
			}
		};
		signal.addEventListener("abort", stop, { once: true });
		child.once("error", reject);
		child.once("close", (code) => {
			signal.removeEventListener("abort", stop);
			if (code === 0) resolve();
			else reject(new Error(`${manager} install failed (${code})`));
		});
	});
}
