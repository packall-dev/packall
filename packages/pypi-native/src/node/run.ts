import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { devNull } from "node:os";
import { join } from "node:path";

import * as Effect from "effect/Effect";

export function run(command: string, args: string[], cwd: string) {
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([key]) => !/^(PIP|UV)_/i.test(key)),
	);
	return Effect.callback<string, Error>((resume) => {
		const child = spawn(command, args, {
			cwd,
			detached: process.platform !== "win32",
			windowsHide: true,
			env: {
				...env,
				PIP_CONFIG_FILE: process.platform === "win32" ? "nul" : devNull,
				TMPDIR: cwd,
				TEMP: cwd,
				TMP: cwd,
			},
			stdio: ["ignore", "pipe", "ignore"],
		});
		let output = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			if (args.includes("-c")) output += chunk;
		});
		// Abort reports an error before the process releases its files.
		let failure: Error | undefined;
		child.on("error", (error) => {
			failure = error;
		});

		const closed = new Promise<void>((resolve) => {
			child.once("close", (code) => {
				resolve();
				if (failure || code !== 0) resume(Effect.fail(new Error(command + " failed")));
				else resume(Effect.succeed(output.trim()));
			});
		});
		return Effect.promise(async () => {
			stopTree(child);
			await closed;
		});
	});
}

function stopTree(child: ChildProcess) {
	const { pid } = child;
	if (!pid) return;
	if (process.platform === "win32") {
		if (child.exitCode !== null || child.signalCode !== null) return;
		const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
		const result = spawnSync(taskkill, ["/pid", String(pid), "/t", "/f"], {
			windowsHide: true,
			stdio: "ignore",
		});
		if (result.status !== 0) child.kill();
		return;
	}
	try {
		process.kill(-pid, "SIGKILL");
	} catch {
		child.kill("SIGKILL");
	}
}
