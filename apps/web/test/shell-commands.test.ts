/**
 * The commands the terminal registers for the CLI, each under its own name.
 */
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
	it.each([["packall"], ["npmb"]])("runs %s under its own name", async (name) => {
		const { printed, exitCode } = await shell()(`${name} --help`);

		expect(exitCode).toBe(0);
		expect(printed).toContain(`${name} [flags]`);
	});

	it("names npmb in npmb's own errors", async () => {
		const { printed, exitCode } = await shell()("npmb");

		expect(exitCode).not.toBe(0);
		expect(printed).toContain("npmb --file package.json");
		expect(printed).not.toContain("packall");
	});

	it("gives npmb no --ecosystem", async () => {
		const run = shell();

		expect((await run("npmb -e npm ms --dry-run")).printed).toContain("Unrecognized flag: -e");
		expect((await run("npmb --help")).printed).not.toContain("--ecosystem");
		expect((await run("packall --help")).printed).toContain("--ecosystem");
	});
});
