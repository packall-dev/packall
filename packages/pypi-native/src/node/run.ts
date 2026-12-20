import { spawn } from "node:child_process";
import { devNull } from "node:os";

export function run(command: string, args: string[], cwd: string, signal: AbortSignal) {
	signal.throwIfAborted();
	const env = Object.fromEntries(
		Object.entries(process.env).filter(([key]) => !/^(PIP|UV)_/i.test(key)),
	);
	return new Promise<string>((resolve, reject) => {
		const child = spawn(command, args, {
			cwd,
			signal,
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
		child.once("close", (code) => {
			if (failure) reject(failure);
			else if (code !== 0) reject(new Error(`${command} failed`));
			else resolve(output.trim());
		});
	});
}
