import { Bash } from "just-bash/browser";
import { describe, expect, it } from "vitest";

import { shellCommands } from "../src/features/runner/shell/commands";

const HOME = "/home/user";

/** A shell with the runner's commands, returning everything a line printed. */
const shell = () => {
	let written = "";

	const bash = new Bash({ cwd: HOME, env: { HOME, PWD: HOME } });
	for (const command of shellCommands({
		write: (text) => void (written += text),
		columns: () => 80,
		rows: () => 24,
		input: { acquire: () => () => {} },
		onArtifacts: () => {},
		onDownload: () => {},
		signal: () => undefined,
	})) {
		bash.registerCommand(command);
	}

	return async (line: string) => {
		written = "";
		const result = await bash.exec(line, { cwd: HOME, env: { PWD: HOME } });
		return { exitCode: result.exitCode, printed: written + result.stdout };
	};
};

describe("the CLI's commands in the terminal", () => {
	it.each(["packall", "npmb"])("runs %s under its own name", async (name) => {
		const { printed, exitCode } = await shell()(`${name} --help`);

		expect.soft(exitCode).toBe(0);
		expect.soft(printed).toContain(`${name} [flags]`);
	});
});
