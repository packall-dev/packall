/**
 * What a run in the runner is counted as.
 *
 * The event is an allow-list: an outcome and a layout, each from a fixed
 * vocabulary. The case that matters most is the last one — a value typed after
 * `--layout` that is not a layout never reaches the event as typed.
 */
import { Bash } from "just-bash/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bundleCommand } from "@packall/cli";
import { npmbCommand } from "@packall/npm/command";
import { shellCommands } from "../src/features/runner/shell/commands";
import { runEvent } from "../src/features/runner/shell/usage";
import { RunOutcome } from "../src/lib/browser";

const completed = { outcome: RunOutcome.Completed, exitCode: 0, hasRun: true };

describe("runEvent", () => {
	it("tells a success, a failure and an interruption apart", () => {
		expect(runEvent(bundleCommand, [], completed).outcome).toBe("succeeded");
		expect(runEvent(bundleCommand, [], { ...completed, exitCode: 1 }).outcome).toBe("failed");
		expect(
			runEvent(bundleCommand, [], {
				outcome: RunOutcome.Interrupted,
				exitCode: 130,
				hasRun: true,
			}).outcome,
		).toBe("interrupted");
	});

	it.each([
		["packall", bundleCommand],
		["npmb", npmbCommand],
	])("records a run of %s under that name", (name, command) => {
		expect(runEvent(command, [], completed).program).toBe(name);
	});

	it("records the layout as it was asked for, in either spelling", () => {
		expect(runEvent(bundleCommand, ["react", "--layout", "single"], completed).layout).toBe(
			"single",
		);
		expect(runEvent(bundleCommand, ["--layout=flat", "react"], completed).layout).toBe("flat");
	});

	it("says a run that did not ask for a layout left it at its default", () => {
		expect(runEvent(bundleCommand, ["react@19.2.8"], completed).layout).toBe("default");
	});

	it("never sends a layout value that is not a layout", () => {
		expect(runEvent(bundleCommand, ["--layout", "@acme/private"], completed).layout).toBe(
			"invalid",
		);
		expect(runEvent(bundleCommand, ["--layout"], completed).layout).toBe("invalid");
	});
});

const HOME = "/home/user";

/** A shell with the runner's commands, and the events it counts. */
const countingShell = () => {
	const events: Array<string> = [];
	const programs: Array<unknown> = [];
	vi.stubGlobal("umami", {
		track: (event: string, data?: { readonly program?: unknown }) => {
			events.push(event);
			programs.push(data?.program);
		},
	});

	const bash = new Bash({ cwd: HOME, env: { HOME, PWD: HOME } });
	for (const command of shellCommands({
		write: () => {},
		columns: () => 80,
		rows: () => 24,
		input: { acquire: () => () => {} },
		onArtifacts: () => {},
		onDownload: () => {},
		signal: () => undefined,
	})) {
		bash.registerCommand(command);
	}

	return {
		events,
		programs,
		run: (line: string) => bash.exec(line, { cwd: HOME, env: { PWD: HOME } }),
	};
};

describe("a run, as counted", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("counts nothing that never reached packall itself", async () => {
		const shell = countingShell();
		await shell.run("about");
		await shell.run("packall --help");
		await shell.run("packall --version");
		await shell.run("packall --no-such-flag");
		await shell.run("packall --file missing.json");

		expect(shell.events).toEqual([]);
	});

	it("counts a run that reached packall, even one that failed", async () => {
		const shell = countingShell();
		// No specs: the handler runs and says there is nothing to bundle.
		const result = await shell.run("packall --dry-run");

		expect(result.exitCode).not.toBe(0);
		expect(shell.events).toEqual(["run"]);
	});

	it("counts each command under the name it was typed as", async () => {
		const shell = countingShell();
		await shell.run("packall --dry-run");
		await shell.run("npmb --dry-run");

		expect(shell.programs).toEqual(["packall", "npmb"]);
	});
});
