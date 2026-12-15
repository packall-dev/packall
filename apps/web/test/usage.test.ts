/**
 * What a run in the runner is counted as.
 *
 * The event is an allow-list: the command's name, an outcome, a failure reason,
 * an input kind and a layout, each from a fixed vocabulary. The cases that matter most say what
 * never reaches the event: a value typed after `--layout` that is not a
 * layout, the path given to `--file`, and a failure that names no kind.
 */
import { Bash } from "just-bash/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bundleCommand } from "@packall/cli";
import { npmbCommand } from "@packall/npm/command";
import { pypibCommand } from "@packall/pypi/command";
import { shellCommands } from "../src/features/runner/shell/commands";
import { runEvent } from "../src/features/runner/shell/usage";
import { RunOutcome } from "../src/lib/browser";

vi.mock("../src/configs/analytics.config", () => ({ analyticsConfig: { enabled: true } }));

const completed = { outcome: RunOutcome.Completed, exitCode: 0, hasRun: true };
const failed = { ...completed, exitCode: 1 };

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
		["pypib", pypibCommand],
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

	it.each([
		["InputError", "input"],
		["ConfigError", "input"],
		["ExperimentalNotEnabledError", "input"],
		["UnknownExperimentalError", "input"],
		["InvalidSpecError", "input"],
		["UnrecognizedInputFileError", "input"],
		["LockfileOutOfDateError", "lockfile"],
		["RegistryUnreachableError", "unreachable"],
		["RegistryResponseUnavailableError", "opaque"],
		["RegistryResponseError", "bad-response"],
		["AuthenticationError", "auth"],
		["NoMatchingVersionsError", "not-found"],
		["VersionConflictError", "conflict"],
		["IntegrityError", "integrity"],
		["OutputError", "output"],
		["PlatformError", "output"],
	])("names a failure tagged %s as %s", (tag, reason) => {
		expect(
			runEvent(bundleCommand, [], { ...failed, failure: { handled: true, tag } }).reason,
		).toBe(reason);
	});

	it("calls a reported failure with no tag untagged", () => {
		expect(
			runEvent(bundleCommand, [], { ...failed, failure: { handled: true, tag: undefined } })
				.reason,
		).toBe("untagged");
	});

	it.each([
		["a tag with no reason yet", { handled: true, tag: "SomethingNewError" } as const],
		["a failure nothing reported", undefined],
	])("calls %s unknown", (_, failure) => {
		expect(runEvent(bundleCommand, [], { ...failed, failure }).reason).toBe("unknown");
	});

	it("calls a failure that escaped the command unexpected", () => {
		expect(runEvent(bundleCommand, [], { ...failed, failure: { handled: false } }).reason).toBe(
			"unexpected",
		);
	});

	it("gives no reason to a run that did not fail", () => {
		expect.soft(runEvent(bundleCommand, [], completed)).not.toHaveProperty("reason");
		expect
			.soft(
				runEvent(bundleCommand, [], {
					outcome: RunOutcome.Interrupted,
					exitCode: 130,
					hasRun: true,
				}),
			)
			.not.toHaveProperty("reason");
	});

	it.each([
		[["--file", "package.json"]],
		[["--npm:file", "package.json"]],
		[["--pypi:file=package.json"]],
		[["-f", "package.json"]],
		[["--file=package.json"]],
		[["-qf", "package.json"]],
		[["-yqf", "package.json"]],
		[["-fpackage.json"]],
		[["--spec-file", "package.json"]],
		[["--specs-file=package.json"]],
	])("says a run with %j read a file, and not which", (args) => {
		const event = runEvent(bundleCommand, args, completed);

		expect.soft(event.input).toBe("file");
		expect.soft(JSON.stringify(event)).not.toContain("package.json");
	});

	it.each([
		[["react", "--layout", "flat"]],
		[["-q", "react"]],
		[["-ofoo", "react"]],
		[["--", "--npm:file"]],
	])("says a run with %j had its specs typed", (args) => {
		expect(runEvent(bundleCommand, args, completed).input).toBe("typed");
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
const countingShell = (write: (text: string) => void = () => {}) => {
	const events: Array<string> = [];
	const programs: Array<unknown> = [];
	const reasons: Array<unknown> = [];
	const inputs: Array<unknown> = [];
	vi.stubGlobal("umami", {
		track: (
			event: string,
			data?: {
				readonly program?: unknown;
				readonly reason?: unknown;
				readonly input?: unknown;
			},
		) => {
			events.push(event);
			programs.push(data?.program);
			reasons.push(data?.reason);
			inputs.push(data?.input);
		},
	});

	const bash = new Bash({ cwd: HOME, env: { HOME, PWD: HOME } });
	for (const command of shellCommands({
		write,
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
		reasons,
		inputs,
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
		await shell.run("pypib --dry-run");

		expect(shell.programs).toEqual(["packall", "npmb", "pypib"]);
	});

	it.each([
		// No specs: the handler fails with the CLI's own `InputError`.
		["packall --dry-run", "input"],
		["echo '{' > package.json; packall --dry-run --file package.json", "input"],
	])("says why `%s` failed, as %s", async (line, reason) => {
		const shell = countingShell();
		await shell.run(line);

		expect(shell.reasons).toEqual([reason]);
	});

	it("calls a failure that escaped the command unexpected", async () => {
		// The first write throws inside the handler, which no error type covers.
		let broken = true;
		const shell = countingShell(() => {
			if (!broken) return;
			broken = false;
			throw new Error("the terminal went away");
		});
		await shell.run("packall --dry-run");

		expect(shell.reasons).toEqual(["unexpected"]);
	});

	it("says a run that read a file through grouped short flags read a file", async () => {
		const shell = countingShell();
		await shell.run("echo '{}' > package.json; packall --dry-run -qf package.json");

		expect(shell.inputs).toEqual(["file"]);
	});
});
