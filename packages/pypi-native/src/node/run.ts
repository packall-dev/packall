import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { devNull } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";

import * as Data from "effect/Data";
import * as Effect from "effect/Effect";

export class RunError extends Data.TaggedError("RunError")<{
	readonly message: string;
	readonly missing: boolean;
	/** The last lines of the command's error output. */
	readonly lines: readonly string[];
}> {}

export function run(command: string, args: string[], cwd: string) {
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([key]) => !/^(PIP|UV)_/i.test(key)),
	);
	return Effect.callback<string, RunError>((resume) => {
		const child = spawn(command, args, {
			cwd,
			detached: process.platform !== "win32",
			windowsHide: true,
			env: {
				...env,
				// Pip skips every config file only when this equals Python's os.devnull,
				// which is "nul" on Windows. Node's devNull there is a different path.
				PIP_CONFIG_FILE: process.platform === "win32" ? "nul" : devNull,
				TMPDIR: cwd,
				TEMP: cwd,
				TMP: cwd,
			},
			stdio: ["ignore", "pipe", "pipe"],
		});
		let output = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			output += chunk;
		});
		let errors = "";
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			errors += chunk;
		});
		// Abort reports an error before the process releases its files.
		let failure: NodeJS.ErrnoException | undefined;
		child.on("error", (error) => {
			failure = error;
		});

		const closed = new Promise<void>((resolve) => {
			child.once("close", (code) => {
				resolve();
				if (!failure && code === 0) return resume(Effect.succeed(output.trim()));
				const lines = stripVTControlCharacters(errors)
					.split(/\r?\n/)
					.filter((line) => line.trim());
				resume(
					Effect.fail(
						new RunError({
							message: command + " failed",
							missing: failure?.code === "ENOENT",
							lines: lines.slice(-10),
						}),
					),
				);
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
