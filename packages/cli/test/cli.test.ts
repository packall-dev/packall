import { join, resolve } from "node:path";

import { NodeCrypto, NodePath, NodeServices } from "@effect/platform-node";
import * as Cause from "effect/Cause";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Runtime from "effect/Runtime";
import * as Stdio from "effect/Stdio";
import * as Terminal from "effect/Terminal";
import { describe, expect, it, vi } from "vitest";

import { bundleCommand, cli } from "@packall/cli";
import type { BundleContext, BundleResult, Resolution, ResolvedPackage } from "@packall/core";
import { makeEcosystems } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import type { BundleCommand, Config } from "@packall/host/cli";
import {
	availablePlatforms as platformsIn,
	collectInput,
	decideLayout,
	definePlugin,
	equivalentCommand,
	exitCodeOf,
	formatError,
	importerPath,
	InputError,
	lockfileCandidates,
	makeBundleCommand,
	parseForce,
	parseLockfilePolicy,
	parsePlatforms,
	relativeToCwd,
	runCommand,
	toJson,
	toText,
	Tty,
} from "@packall/host/cli";
import { layerTransport } from "@packall/host/node";
import type { NpmDist } from "@packall/npm";
import { NpmEcosystem } from "@packall/npm";
import type { Npmrc } from "@packall/npm/command";
import { npmPlugin, npmbCommand } from "@packall/npm/command";
import { layerNpmrc } from "@packall/npm/node";
import type { Transport } from "@packall/plugin";
import { Plugin, Setting } from "@packall/plugin";
import { PypiEcosystem } from "@packall/pypi";
import { pypiPlugin, pypibCommand } from "@packall/pypi/command";
import { scriptedTerminal } from "./printed-by.js";

const npm = new NpmEcosystem();

/** A run whose only ecosystem is npm, following every edge on every platform. */
const npmRun = makeEcosystems(npm);

const runEffect = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect);

/** A `--layout-threshold` of `n`, as `decideLayout` receives it. */
const given = (n: number) => ({ threshold: Option.some(n) });

/** Node's own path implementation, as a value rather than a layer. */
const nodePath = Effect.runSync(
	Effect.provide(
		Effect.gen(function* () {
			return yield* Path.Path;
		}),
		NodePath.layer,
	),
);

/**
 * A host for the formatting helpers.
 *
 * The real `Path` implementation, because these assertions are about separator
 * handling and drive letters — a posix stub would pass on Windows while the
 * shipped binary did something else. Writes are collected so a test can assert
 * on them instead of them escaping to the real stderr.
 */
const testTty = (
	cwd: string = process.cwd(),
): Tty.Service & {
	readonly written: Array<string>;
} => {
	const written: Array<string> = [];
	return {
		isInteractive: false,
		canPrompt: false,
		platform: process.platform,
		columns: 80,
		write: (text) => void written.push(text),
		writeOut: (text) => void written.push(text),
		exit: () => {},
		cwd,
		path: nodePath,
		written,
	};
};

const pipedStdout = { stdin: true, stdout: false, stderr: true };

const runCli = async (
	args: ReadonlyArray<string>,
	terminals: { stdin: boolean; stdout: boolean; stderr: boolean },
	command?: BundleCommand<Npmrc | Transport>,
) => {
	const stdout: Array<string> = [];
	const stderr: Array<string> = [];
	const read = vi.fn<() => void>();
	const console: Console.Console = Object.assign(Object.create(globalThis.console), {
		log: (text: string) => stdout.push(text),
		error: (text: string) => stderr.push(text),
	});
	const program = command ? runCommand(command, args) : cli;
	const exit = await program.pipe(
		Effect.provideService(Console.Console, console),
		Effect.provide(Stdio.layerTest({ args: Effect.succeed(command ? [] : args) })),
		// Node's terminal draws on stdout unless the command redirects it.
		Effect.provide(Layer.effect(Terminal.Terminal)(scriptedTerminal([], stdout, read))),
		Effect.provide(
			Layer.mergeAll(
				NodeServices.layer,
				NodeCrypto.layerDigest,
				layerArchiver,
				layerNpmrc,
				layerTransport,
				Layer.succeed(Tty)({
					...testTty(),
					canPrompt: terminals.stdin,
					isInteractive: terminals.stderr,
					stdoutIsTerminal: terminals.stdout,
					write: (text) => void stderr.push(text),
					writeOut: (text) => void stdout.push(text),
				}),
			),
		),
		Effect.runPromiseExit,
	);
	return { exit, read, stdout: stdout.join(""), stderr: stderr.join("") };
};

it.each([
	{ stdin: true, stdout: true, stderr: false },
	{ stdin: false, stdout: false, stderr: true },
])(
	"guards the public cli wizard with help styled for stderr when terminals are %o",
	async (terminals) => {
		const { exit, read, stdout, stderr } = await runCli(["--wizard"], terminals);
		const error = Exit.isFailure(exit) && Cause.squash(exit.cause);
		expect.soft(error).toMatchObject({ _tag: "ShowHelp" });
		expect.soft(exitCodeOf(error)).toBe(2);
		expect.soft(read).not.toHaveBeenCalled();
		expect.soft(stdout).toBe("");
		expect.soft(stderr).toContain("USAGE");
		expect.soft(stderr).toContain("Omit --wizard");
		expect.soft(stderr.includes("\u001b[")).toBe(terminals.stderr);
	},
);

it.each([
	{ args: ["--help"], terminals: { stdin: true, stdout: true, stderr: false } },
	{ args: ["--help"], terminals: pipedStdout },
	{ args: ["--wizard", "--help"], terminals: pipedStdout },
])("styles requested help for stdout without reading input for %o", async ({ args, terminals }) => {
	const { exit, read, stdout, stderr } = await runCli(args, terminals);
	expect.soft(Exit.isSuccess(exit)).toBe(true);
	expect.soft(read).not.toHaveBeenCalled();
	expect.soft(stdout).toContain("USAGE");
	expect.soft(stdout.includes("\u001b[")).toBe(terminals.stdout);
	expect.soft(stderr).toBe("");
});

vi.mock("../package.json", () => ({ default: { version: "1.2.3" } }));
vi.mock("@packall/npm/package.json", async (original) => ({
	default: { ...(await original<{ default: object }>()).default, version: "2.3.4" },
}));
vi.mock("@packall/pypi/package.json", async (original) => ({
	default: { ...(await original<{ default: object }>()).default, version: "3.4.5" },
}));
vi.mock("@packall/core/package.json", () => ({ default: { version: "4.5.6" } }));
vi.mock("@packall/host/package.json", () => ({ default: { version: "5.6.7" } }));

it.each([
	["packall v1.2.3", undefined],
	["packall v1.2.3", bundleCommand],
	["npmb v2.3.4", npmbCommand],
	["pypib v3.4.5", pypibCommand],
] as const)("reports only %s through the public runner", async (expected, command) => {
	const { stdout, stderr } = await runCli(["--version"], pipedStdout, command);
	expect(stdout).toBe(expected);
	expect(stderr).toBe("");
});

it("passes a trailing flag value from Stdio through cli to the command handler", async () => {
	const { exit, stdout, stderr } = await runCli(
		["--no-config", "--print-config", "--retries", "0"],
		pipedStdout,
	);
	expect(Exit.isSuccess(exit)).toBe(true);
	expect(stderr).toBe("");
	expect(JSON.parse(stdout).harness.retries).toBe(0);
});

it.each(["--yes", "--non-interactive", "--dry-run", "--accessible"])(
	"refuses the wizard before reading an interactive terminal under %s",
	async (flag) => {
		const { exit, read, stdout, stderr } = await runCli(["--wizard", flag], pipedStdout);
		expect(Exit.isFailure(exit) && exitCodeOf(Cause.squash(exit.cause))).toBe(2);
		expect(read).not.toHaveBeenCalled();
		expect(stdout).toBe("");
		expect(stderr).toContain("Omit --wizard");
	},
);

it("writes only a JSON failure to stderr when --json rules out the wizard", async () => {
	const { exit, read, stdout, stderr } = await runCli(["--wizard", "--json"], pipedStdout);
	expect(Exit.isFailure(exit) && exitCodeOf(Cause.squash(exit.cause))).toBe(2);
	expect(read).not.toHaveBeenCalled();
	expect(stdout).toBe("");
	expect(JSON.parse(stderr)).toMatchObject({
		ok: false,
		error: { code: "invalid_value", message: expect.stringContaining("Omit --wizard") },
	});
});

it.each([
	["cli", undefined],
	["runCommand", bundleCommand],
] as const)("%s prompts on stderr with piped stdout and cancels on EOF", async (_, command) => {
	const { exit, read, stdout, stderr } = await runCli(["--wizard"], pipedStdout, command);
	expect(read).toHaveBeenCalled();
	expect(stdout).toBe("");
	expect(stderr).toContain("Ecosystem");
	expect(stderr).toContain("Input ended");
	const onExit = vi.fn<(code: number) => void>();
	Runtime.defaultTeardown(exit, onExit);
	expect(onExit).toHaveBeenCalledWith(130);
});

const stripAnsi = (text: string) =>
	// oxlint-disable-next-line no-control-regex -- Strip ANSI CSI sequences when reading prompt frames.
	text.replaceAll(/\u001b\[[0-9;?]*[A-Za-z]/g, "");

const runInteractiveWizard = async (
	args: ReadonlyArray<string>,
	respond: (question: string, frame: string) => string | undefined,
	command: BundleCommand<Npmrc | Transport> = bundleCommand,
) => {
	const stdout: Array<string> = [];
	const stderr: Array<string> = [];
	const questions: Array<string> = [];
	let lastQuestion = "";
	const input = Effect.runSync(Queue.unbounded<Terminal.UserInput, Cause.Done>());
	const feed = (text: string) => {
		for (const ch of text) {
			if (ch === "\u0003") {
				Queue.endUnsafe(input);
				return;
			}
			Queue.offerUnsafe(input, {
				input: ch === "\r" || ch === "\t" ? Option.none() : Option.some(ch),
				key: {
					name:
						ch === "\r"
							? "return"
							: ch === "\t"
								? "tab"
								: /^[\da-z]$/i.test(ch)
									? ch.toLowerCase()
									: "",
					ctrl: false,
					meta: false,
					shift: /^[A-Z]$/.test(ch),
				},
			});
		}
	};
	const observe = (chunk: string) => {
		const clean = stripAnsi(chunk);
		const lines = clean.split(/\r?\n/).filter((line) => line.trim().startsWith("?"));
		const question = lines.at(-1)?.trim();
		if (question === undefined) return;
		if (question === lastQuestion && !clean.includes("Enter a whole number")) return;
		lastQuestion = question;
		questions.push(question);
		const reply = respond(question, clean);
		if (reply !== undefined) feed(reply);
	};
	const console: Console.Console = Object.assign(Object.create(globalThis.console), {
		log: (text: string) => stdout.push(text),
		error: (text: string) => stderr.push(text),
	});
	const terminal = Terminal.make({
		columns: Effect.succeed(100),
		rows: Effect.succeed(24),
		size: Effect.gen(function* () {
			const queue = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
			yield* Queue.offer(queue, { columns: 100, rows: 24 });
			return queue;
		}),
		readInput: Effect.succeed(input),
		readLine: Effect.succeed(""),
		display: (text) =>
			Effect.sync(() => {
				stderr.push(text);
				observe(text);
			}),
	});
	const exit = await runCommand(command, args).pipe(
		Effect.provideService(Console.Console, console),
		Effect.provide(Stdio.layerTest({ args: Effect.succeed([]) })),
		Effect.provide(Layer.succeed(Terminal.Terminal, terminal)),
		Effect.provide(
			Layer.mergeAll(
				NodeServices.layer,
				NodeCrypto.layerDigest,
				layerArchiver,
				layerNpmrc,
				layerTransport,
				Layer.succeed(Tty)({
					...testTty(),
					canPrompt: true,
					isInteractive: true,
					stdoutIsTerminal: true,
					write: (text) => {
						stderr.push(text);
						observe(text);
					},
					writeOut: (text) => void stdout.push(text),
				}),
			),
		),
		Effect.runPromiseExit,
	);
	return { exit, questions, stdout: stdout.join(""), stderr: stripAnsi(stderr.join("")) };
};

const mirrorPluginFor = (id: string) =>
	definePlugin({
		id,
		descriptors: {},
		help: npmPlugin.help,
		preflightTimeoutMs: npmPlugin.preflightTimeoutMs,
		plugin: Plugin.make({
			id,
			version: "1.0.0",
			description: `${id} test plugin`,
			settings: { mirror: Setting.String },
			rules: () => {
				throw new Error("Unexpected rules call");
			},
			registry: () => Effect.die("Unexpected registry call"),
		}),
	});

describe("wizard counts and supplied lists", () => {
	it("rejects a package name at Spec count with a retry and never asks Spec count twice", async () => {
		let sentInvalid = false;
		let retried = false;
		let specPrompts = 0;
		const { exit, questions, stdout, stderr } = await runInteractiveWizard(
			["--wizard"],
			(q, frame) => {
				if (q.includes("Spec (--spec) count")) {
					if (!sentInvalid) {
						sentInvalid = true;
						return "is-number@7.0.0\r";
					}
					if (!retried && frame.includes("Enter a whole number")) {
						retried = true;
						return "1\r";
					}
					return undefined;
				}
				if (q.includes("Spec (--spec)")) {
					if (specPrompts === 0) {
						specPrompts += 1;
						return "is-number@7.0.0\r";
					}
					return undefined;
				}
				if (q.includes("Run this command?")) return "\t\r";
				return "\r";
			},
		);
		expect.soft(Exit.isSuccess(exit)).toBe(true);
		expect.soft(retried).toBe(true);
		expect.soft(specPrompts).toBe(1);
		expect.soft(stdout).toBe("");
		expect.soft(stderr).toContain("Enter a whole number 0 or greater");
		expect.soft(stderr).toContain("$ packall pack --spec is-number@7.0.0");
		expect.soft(questions.some((q) => /^\?\s+Spec count\b/.test(q))).toBe(false);
	});

	it("preserves valid multi-item counts without asking Spec count again", async () => {
		let sentCount = false;
		const entered = ["ms@2.1.3", "is-number@7.0.0"];
		let specIndex = 0;
		const { exit, questions, stderr } = await runInteractiveWizard(["--wizard"], (q) => {
			if (q.includes("Spec (--spec) count")) {
				if (!sentCount) {
					sentCount = true;
					return "2\r";
				}
				return undefined;
			}
			if (q.includes("Spec (--spec)") && /[»›]$/.test(q)) {
				const next = entered[specIndex];
				specIndex += 1;
				return next === undefined ? undefined : `${next}\r`;
			}
			if (q.includes("Spec (--spec)")) return undefined;
			if (q.includes("Run this command?")) return "\t\r";
			return "\r";
		});
		expect.soft(Exit.isSuccess(exit)).toBe(true);
		expect.soft(specIndex).toBe(2);
		expect.soft(stderr).toContain("$ packall pack --spec ms@2.1.3 --spec is-number@7.0.0");
		expect.soft(questions.some((q) => /^\?\s+Spec count\b/.test(q))).toBe(false);
	});

	it.each([
		["positional spec", ["is-number@7.0.0", "--wizard"], "$ packall pack is-number@7.0.0"],
		[
			"--spec flag",
			["--spec", "is-number@7.0.0", "--wizard"],
			"$ packall pack --spec is-number@7.0.0",
		],
		["trailing operand after --", ["--wizard", "--", "-name"], "$ packall pack -- -name"],
	])("skips Spec count when %s was already supplied", async (_, args, expectedCommand) => {
		const { exit, questions, stderr } = await runInteractiveWizard(args, (q) =>
			q.includes("Run this command?") ? "\t\r" : "\r",
		);
		expect.soft(Exit.isSuccess(exit)).toBe(true);
		expect.soft(questions.some((q) => q.includes("Spec (--spec)"))).toBe(false);
		expect.soft(questions.some((q) => /^\?\s+Spec count\b/.test(q))).toBe(false);
		expect.soft(stderr).toContain(expectedCommand);
	});

	it("skips a previously supplied repeatable flag list such as --registry", async () => {
		const { exit, questions, stderr } = await runInteractiveWizard(
			["--registry", "https://mirror.example/", "--wizard"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
		);
		expect.soft(Exit.isSuccess(exit)).toBe(true);
		expect.soft(questions.some((q) => q.includes("Registry (--registry)"))).toBe(false);
		expect.soft(stderr).toContain("--registry https://mirror.example/");
	});

	it.each([
		["npmb", npmbCommand, "is-number@7.0.0"],
		["pypib", pypibCommand, "requests==2.32.3"],
	] as const)(
		"validates counts and omits duplicate Spec count on %s",
		async (name, command, spec) => {
			let sentInvalid = false;
			let retried = false;
			let sentSpec = false;
			const { exit, questions, stderr } = await runInteractiveWizard(
				["--wizard"],
				(q, frame) => {
					if (q.includes("Spec (--spec) count")) {
						if (!sentInvalid) {
							sentInvalid = true;
							return `${spec}\r`;
						}
						if (!retried && frame.includes("Enter a whole number")) {
							retried = true;
							return "1\r";
						}
						return undefined;
					}
					if (q.includes("Spec (--spec)") && !sentSpec) {
						sentSpec = true;
						return `${spec}\r`;
					}
					if (q.includes("Spec (--spec)")) return undefined;
					if (q.includes("Run this command?")) return "\t\r";
					return "\r";
				},
				command,
			);
			expect.soft(Exit.isSuccess(exit)).toBe(true);
			expect.soft(retried).toBe(true);
			expect.soft(stderr).toContain(`$ ${name} --spec ${spec}`);
			expect.soft(questions.some((q) => /^\?\s+Spec count\b/.test(q))).toBe(false);
		},
	);

	it("cancels with exit 130 on Ctrl+C after an invalid count entry", async () => {
		let sentInvalid = false;
		const { exit, stderr } = await runInteractiveWizard(["--wizard"], (q, frame) => {
			if (q.includes("Spec (--spec) count")) {
				if (!sentInvalid) {
					sentInvalid = true;
					return "is-number@7.0.0\r";
				}
				if (frame.includes("Enter a whole number")) return "\u0003";
				return undefined;
			}
			return "\r";
		});
		expect.soft(stderr).toContain("Enter a whole number 0 or greater");
		expect.soft(stderr).toContain("Input ended");
		const onExit = vi.fn<(code: number) => void>();
		Runtime.defaultTeardown(exit, onExit);
		expect(onExit).toHaveBeenCalledWith(130);
	});

	it("renders InvalidInvocation diagnostics once when a confirmed wizard run fails parsing", async () => {
		const { exit, stdout, stderr } = await runInteractiveWizard(
			["--wizard", "--file", "nonexistent-yl266"],
			() => "\r",
		);
		const error = Exit.isFailure(exit) && Cause.squash(exit.cause);
		expect.soft(error).toMatchObject({ _tag: "ShowHelp" });
		expect.soft(exitCodeOf(error)).toBe(2);
		expect.soft(stdout).toBe("");
		expect.soft(stderr.split("USAGE").length - 1).toBe(1);
		expect.soft(stderr.split("ERROR").length - 1).toBe(1);
		expect.soft(stderr).toContain("nonexistent-yl266");
	});

	it.each([
		["separate value", ["--wizard", "--log-level", "info"], "--log-level info"],
		["inline value", ["--wizard", "--log-level=info"], "--log-level=info"],
	])("still asks Spec count when global --log-level uses %s", async (_, args, expectedFlag) => {
		const { exit, questions, stderr } = await runInteractiveWizard(args, (q) =>
			q.includes("Run this command?") ? "\t\r" : "\r",
		);
		expect.soft(Exit.isSuccess(exit)).toBe(true);
		expect.soft(questions.some((q) => q.includes("Spec (--spec) count"))).toBe(true);
		expect.soft(stderr).toContain(expectedFlag);
	});

	it("still skips Spec count when a positional spec follows --log-level info", async () => {
		const { exit, questions, stderr } = await runInteractiveWizard(
			["--wizard", "--log-level", "info", "is-number@7.0.0"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
		);
		expect.soft(Exit.isSuccess(exit)).toBe(true);
		expect.soft(questions.some((q) => q.includes("Spec (--spec) count"))).toBe(false);
		expect.soft(stderr).toContain("$ packall pack --log-level info is-number@7.0.0");
	});

	it("preserves uppercase positional spec YES after --wizard on pypib", async () => {
		const { exit, questions, stderr } = await runInteractiveWizard(
			["--wizard", "YES"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
			pypibCommand,
		);
		expect.soft(Exit.isSuccess(exit)).toBe(true);
		expect.soft(questions.some((q) => q.includes("Spec (--spec) count"))).toBe(false);
		expect.soft(stderr).toContain("$ pypib YES");
	});

	it("suppresses conflicting same-owner scoped registry/file/lockfile prompts while preserving other ecosystems", async () => {
		const genericReg = await runInteractiveWizard(
			["-e", "npm", "--registry", "https://mirror.example/", "--wizard"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
		);
		expect.soft(Exit.isSuccess(genericReg.exit)).toBe(true);
		expect
			.soft(genericReg.questions.some((q) => q.includes("Npm:registry (--npm:registry)")))
			.toBe(false);
		expect
			.soft(genericReg.questions.some((q) => q.includes("Pypi:registry (--pypi:registry)")))
			.toBe(true);

		const scopedReg = await runInteractiveWizard(
			["--npm:registry", "https://mirror.example/", "--wizard"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
		);
		expect.soft(Exit.isSuccess(scopedReg.exit)).toBe(true);
		expect
			.soft(scopedReg.questions.some((q) => q.includes("Registry (--registry)")))
			.toBe(false);
		expect
			.soft(scopedReg.questions.some((q) => q.includes("Pypi:registry (--pypi:registry)")))
			.toBe(true);

		const prefixedReg = await runInteractiveWizard(
			["--registry", "pypi:https://mirror.example/simple/", "--wizard"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
		);
		expect.soft(Exit.isSuccess(prefixedReg.exit)).toBe(true);
		expect
			.soft(prefixedReg.questions.some((q) => q.includes("Pypi:registry (--pypi:registry)")))
			.toBe(false);
		expect
			.soft(prefixedReg.questions.some((q) => q.includes("Npm:registry (--npm:registry)")))
			.toBe(true);

		const genericFile = await runInteractiveWizard(
			["-e", "npm", "--file", "package.json", "--lockfile", "off", "--wizard"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
		);
		expect.soft(Exit.isSuccess(genericFile.exit)).toBe(true);
		expect
			.soft(genericFile.questions.some((q) => q.includes("Npm:file (--npm:file)")))
			.toBe(false);
		expect
			.soft(genericFile.questions.some((q) => q.includes("Npm:lockfile (--npm:lockfile)")))
			.toBe(false);
		expect
			.soft(genericFile.questions.some((q) => q.includes("Pypi:file (--pypi:file)")))
			.toBe(true);
		expect
			.soft(genericFile.questions.some((q) => q.includes("Pypi:lockfile (--pypi:lockfile)")))
			.toBe(true);

		const scopedFile = await runInteractiveWizard(
			["--npm:file", "package.json", "--npm:lockfile", "off", "--wizard"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
		);
		expect.soft(Exit.isSuccess(scopedFile.exit)).toBe(true);
		expect.soft(scopedFile.questions.some((q) => q.includes("File (--file)"))).toBe(false);
		expect
			.soft(scopedFile.questions.some((q) => q.includes("Lockfile (--lockfile)")))
			.toBe(false);
		expect
			.soft(scopedFile.questions.some((q) => q.includes("Pypi:file (--pypi:file)")))
			.toBe(true);
	});

	it("matches literal --no-config before negation so --no-config false keeps Spec count", async () => {
		const { exit, questions, stderr } = await runInteractiveWizard(
			["--wizard", "--no-config", "false"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
		);
		expect.soft(Exit.isSuccess(exit)).toBe(true);
		expect.soft(questions.some((q) => q.includes("Spec (--spec) count"))).toBe(true);
		expect.soft(questions.some((q) => q.includes("No config (--no-config)"))).toBe(false);
		expect.soft(stderr).toContain("--no-config false");
	});

	it("routes a shared flat plugin alias to the selected ecosystem owner", async () => {
		const command = makeBundleCommand({
			name: "dual",
			toolVersion: "1.0.0",
			default: "alpha",
			ecosystems: [mirrorPluginFor("alpha"), mirrorPluginFor("beta")],
		});

		const betaSelected = await runInteractiveWizard(
			["-e", "beta", "--mirror", "https://beta.example/", "--wizard"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
			command,
		);
		expect.soft(Exit.isSuccess(betaSelected.exit)).toBe(true);
		expect.soft(betaSelected.questions.some((q) => q.includes("(--beta:mirror)"))).toBe(false);
		expect.soft(betaSelected.questions.some((q) => q.includes("(--alpha:mirror)"))).toBe(true);

		const alphaSelected = await runInteractiveWizard(
			["--mirror", "https://alpha.example/", "--wizard"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
			command,
		);
		expect.soft(Exit.isSuccess(alphaSelected.exit)).toBe(true);
		expect
			.soft(alphaSelected.questions.some((q) => q.includes("(--alpha:mirror)")))
			.toBe(false);
		expect.soft(alphaSelected.questions.some((q) => q.includes("(--beta:mirror)"))).toBe(true);
	});

	it("accepts single-letter aliases in long form (--s=tiny, --e pypi, --r=URL)", async () => {
		const specAlias = await runInteractiveWizard(["--s=tiny", "--wizard"], (q) =>
			q.includes("Run this command?") ? "\t\r" : "\r",
		);
		expect.soft(Exit.isSuccess(specAlias.exit)).toBe(true);
		expect.soft(specAlias.questions.some((q) => q.includes("Spec (--spec)"))).toBe(false);

		const ecosystemAndRegistry = await runInteractiveWizard(
			["--e", "pypi", "--r=https://mirror.example/", "--wizard"],
			(q) => (q.includes("Run this command?") ? "\t\r" : "\r"),
		);
		expect.soft(Exit.isSuccess(ecosystemAndRegistry.exit)).toBe(true);
		expect
			.soft(ecosystemAndRegistry.questions.some((q) => q.includes("(--ecosystem)")))
			.toBe(false);
		expect
			.soft(ecosystemAndRegistry.questions.some((q) => q.includes("(--registry)")))
			.toBe(false);
		expect
			.soft(ecosystemAndRegistry.questions.some((q) => q.includes("(--pypi:registry)")))
			.toBe(false);
		expect
			.soft(ecosystemAndRegistry.questions.some((q) => q.includes("(--npm:registry)")))
			.toBe(true);
		expect
			.soft(ecosystemAndRegistry.questions.some((q) => q.includes("Spec (--spec) count")))
			.toBe(true);
	});

	it("treats negative-number tokens like -123 as positional specs while preserving short clusters", async () => {
		const negativeSpec = await runInteractiveWizard(["--wizard", "-123"], (q) =>
			q.includes("Run this command?") ? "\t\r" : "\r",
		);
		expect.soft(Exit.isSuccess(negativeSpec.exit)).toBe(true);
		expect.soft(negativeSpec.questions.some((q) => q.includes("Spec (--spec)"))).toBe(false);
		expect.soft(negativeSpec.stderr).toContain("-123");

		const shortCluster = await runInteractiveWizard(["--wizard", "-qe", "pypi"], (q) =>
			q.includes("Run this command?") ? "\t\r" : "\r",
		);
		expect.soft(Exit.isSuccess(shortCluster.exit)).toBe(true);
		expect.soft(shortCluster.questions.some((q) => q.includes("(--quiet)"))).toBe(false);
		expect.soft(shortCluster.questions.some((q) => q.includes("(--ecosystem)"))).toBe(false);
		expect
			.soft(shortCluster.questions.some((q) => q.includes("Spec (--spec) count")))
			.toBe(true);
	});

	it("keeps required Registration prompt when global flags appear between subcommands", async () => {
		let sentRegistration = false;
		const { exit, questions, stdout, stderr } = await runInteractiveWizard(
			["plugin", "--log-level", "info", "show", "--wizard"],
			(q) => {
				if (q.includes("Registration") && !sentRegistration) {
					sentRegistration = true;
					return "npm\r";
				}
				return "\r";
			},
		);
		expect.soft(Exit.isSuccess(exit)).toBe(true);
		expect.soft(sentRegistration).toBe(true);
		expect.soft(questions.some((q) => q.includes("Registration"))).toBe(true);
		expect.soft(stderr).toContain("$ packall plugin --log-level info show npm");
		expect.soft(stdout).toContain("npm (");
	});

	it("preserves trailing operands after -- when descending into a chosen subcommand", async () => {
		const { exit, questions, stdout, stderr } = await runInteractiveWizard(
			["plugin", "--wizard", "--", "npm"],
			(q) => {
				if (q.includes("Command")) return "j\r";
				if (q.includes("Registration")) return "npm\r";
				return "\r";
			},
		);
		expect.soft(Exit.isSuccess(exit)).toBe(true);
		expect.soft(questions.some((q) => q.includes("Registration"))).toBe(false);
		expect.soft(stderr).toContain("$ packall plugin show -- npm");
		expect.soft(stdout).toContain("npm (");
	});
});

it.each([undefined, "npm"])(
	"reads the command name and version only once with default %s",
	async (fallback) => {
		let names = 0;
		let versions = 0;
		const command = makeBundleCommand({
			ecosystems: [npmPlugin],
			default: fallback,
			get name() {
				return ++names === 1 ? "mirror" : "later";
			},
			get toolVersion() {
				return ++versions === 1 ? "8.7.6" : "9.0.0";
			},
		});
		const version = await runCli(["--version"], pipedStdout, command);
		const help = await runCli(["--help"], pipedStdout, command);
		expect(version.stdout).toBe("mirror v8.7.6");
		expect(help.stdout).toContain("mirror");
		expect(help.stdout).not.toContain("later");
		expect([names, versions]).toEqual([1, 1]);
	},
);

it("accepts all four npm flags on a command built with the npm command plugin", async () => {
	const mirror = makeBundleCommand({
		name: "mirror",
		toolVersion: "1.0.0",
		ecosystems: [npmPlugin],
	});
	const { exit, stdout, stderr } = await runCli(
		[
			"--no-config",
			"--print-config",
			"--no-optional",
			"--no-peer",
			"--npmrc",
			"package.json",
			"--rewrite-tarball-host",
		],
		pipedStdout,
		mirror,
	);
	expect(Exit.isSuccess(exit)).toBe(true);
	expect(stderr).toBe("");
	expect(JSON.parse(stdout).plugins.npm).toMatchObject({
		optional: false,
		peer: false,
		npmrc: resolve("package.json"),
		rewriteTarballHost: true,
	});
});

/** A resolved package carrying only the platform fields under test. */
const resolvedPackage = (
	name: string,
	os?: Array<string>,
	cpu?: Array<string>,
): ResolvedPackage => ({
	ecosystem: "npm",
	name,
	version: "1.0.0",
	manifest: {
		name,
		version: "1.0.0",
		edges: [],
		metadata: { os, cpu },
		dists: [{ tarball: `https://registry/${name}`, filename: `${name}-1.0.0.tgz`, hashes: [] }],
	},
	registry: "https://registry/",
	reasons: [],
});

const reactDist: NpmDist = {
	tarball: "https://r/react.tgz",
	filename: "react-18.2.0.tgz",
	hashes: [],
	integrity: "sha512-abc",
};

const resolutionOf = (packages: ReadonlyArray<ResolvedPackage>): Resolution => ({
	roots: [],
	packages,
	warnings: [],
});

const availablePlatforms = (resolution: Resolution) => platformsIn(resolution, npmRun);

/** The candidate paths a policy would consider, rendered POSIX-style. */
const candidatePathsAt = (
	policy: Parameters<typeof lockfileCandidates>[0],
	directory = "/repo/packages/core",
): ReadonlyArray<string> =>
	lockfileCandidates(policy, directory, nodePath, npm).map(
		(candidate) => `${candidate.path.replaceAll("\\", "/")} @${candidate.importer}`,
	);

describe("decideLayout", () => {
	const base = {
		explicitLayout: false,
		yes: false,
		json: false,
		dryRun: false,
		interactive: true,
		threshold: Option.none<number>(),
		perSpecArchives: 40,
		perSpecEntries: 900,
		uniquePackages: 300,
	};

	const decide = (overrides: Partial<typeof base> = {}) =>
		decideLayout({ ...base, ...overrides })._tag;

	describe("without --layout-threshold, it asks", () => {
		it("asks when the run would write a lot of separate archives", () => {
			expect(decide()).toBe("Ask");
		});

		// Every one of these is a way of saying "do not block".
		it.each([
			["the user passed --layout", { explicitLayout: true }],
			["the user passed --yes", { yes: true }],
			["output is JSON", { json: true }],
			["it is a dry run", { dryRun: true }],
			["nothing is listening", { interactive: false }],
		])("stays silent when %s", (_label, overrides) => {
			expect(decide(overrides)).toBe("Keep");
		});

		it("stays quiet below the archive threshold when duplication is mild", () => {
			expect(decide({ perSpecArchives: 8, perSpecEntries: 376, uniquePackages: 289 })).toBe(
				"Keep",
			);
		});

		// Regression: the rule keyed off total entries, so a handful of ordinary
		// packages dragging in hundreds of transitive deps tripped it at 1.3x —
		// which is what a dependency tree looks like, not a reason to change layout.
		it("ignores entry count inflated by transitive dependencies", () => {
			expect(decide({ perSpecArchives: 3, perSpecEntries: 900, uniquePackages: 800 })).toBe(
				"Keep",
			);
		});

		it("asks on heavy duplication even with few archives", () => {
			expect(decide({ perSpecArchives: 4, perSpecEntries: 600, uniquePackages: 200 })).toBe(
				"Ask",
			);
		});

		// With no duplication there is nothing to offer, so asking would be noise.
		it("stays quiet when single layout would save nothing", () => {
			expect(decide({ perSpecArchives: 5, perSpecEntries: 300, uniquePackages: 300 })).toBe(
				"Keep",
			);
		});
	});

	// Passing the flag is answering the question in advance, so the run acts on
	// it rather than asking it again.
	describe("with --layout-threshold, it switches", () => {
		it("switches to single above the given number of archives", () => {
			expect(decideLayout({ ...base, ...given(10) })).toMatchObject({
				_tag: "Switch",
				layout: "single",
			});
		});

		// Below the count *and* with mild duplication — the base fixture has 3x
		// duplication, which trips the other trigger on its own.
		it("leaves the layout alone when neither trigger fires", () => {
			expect(
				decide({
					...given(100),
					perSpecArchives: 8,
					perSpecEntries: 376,
					uniquePackages: 289,
				}),
			).toBe("Keep");
		});

		// The point of stating a threshold is that it works where a prompt
		// cannot — in CI, behind a pipe, under --yes.
		it.each([
			["--yes", { yes: true }],
			["--json", { json: true }],
			["a dry run", { dryRun: true }],
			["nothing listening", { interactive: false }],
		])("still switches under %s", (_label, overrides) => {
			expect(decide({ ...given(10), ...overrides })).toBe("Switch");
		});

		it("switches on duplication as well as on count", () => {
			expect(
				decide({
					...given(100),
					perSpecArchives: 4,
					perSpecEntries: 600,
					uniquePackages: 200,
				}),
			).toBe("Switch");
		});

		// Zero is the way to decline both behaviours.
		it("neither asks nor switches at 0", () => {
			expect(decide({ ...given(0) })).toBe("Keep");
		});

		// An explicit --layout is the most direct statement there is.
		it("never overrides an explicit --layout", () => {
			expect(decide({ ...given(1), explicitLayout: true })).toBe("Keep");
		});
	});
});

describe("parsePlatforms", () => {
	const linuxAndDarwin = {
		_tag: "Targets",
		targets: [
			{ os: "linux", cpu: "x64" },
			{ os: "darwin", cpu: "arm64" },
		],
	};

	it("defaults to every platform", async () => {
		expect(await runEffect(parsePlatforms([]))).toEqual({ _tag: "All" });
		expect(await runEffect(parsePlatforms(["  "]))).toEqual({ _tag: "All" });
	});

	it("parses a comma-separated list", async () => {
		expect(await runEffect(parsePlatforms(["linux-x64, darwin-arm64"]))).toEqual(
			linuxAndDarwin,
		);
	});

	// PowerShell reads an unquoted `a,b` as an array literal and space-joins it
	// on the way to a native command, so the obvious `--platform win32,linux`
	// arrives as one argument reading "win32 linux".
	it("accepts whitespace as a separator, as PowerShell delivers it", async () => {
		expect(await runEffect(parsePlatforms(["linux-x64 darwin-arm64"]))).toEqual(linuxAndDarwin);
	});

	it("accepts the flag repeated", async () => {
		expect(await runEffect(parsePlatforms(["linux-x64", "darwin-arm64"]))).toEqual(
			linuxAndDarwin,
		);
	});

	it("names every bad value at once", async () => {
		await expect(
			runEffect(parsePlatforms(["linux-x64,nonsense,also-bad-here-too"])),
		).rejects.toThrow(/nonsense/);
	});

	it("keeps a value a plugin reads as its own beside the shared targets, lowercased, once", async () => {
		expect(
			await runEffect(
				parsePlatforms(
					["linux-x64,Manylinux_2_28_x86_64", "manylinux_2_28_x86_64"],
					[npmPlugin, pypiPlugin],
				),
			),
		).toEqual({
			_tag: "Targets",
			targets: [{ os: "linux", cpu: "x64" }],
			raw: ["manylinux_2_28_x86_64"],
		});
	});

	it("refuses a wheel tag when no plugin reads one, and names the tags a plugin reads", async () => {
		await expect(
			runEffect(parsePlatforms(["manylinux_2_28_x86_64"], [npmPlugin])),
		).rejects.toThrow("Unrecognised --platform value(s): manylinux_2_28_x86_64\n");
		await expect(
			runEffect(parsePlatforms(["nonsense"], [npmPlugin, pypiPlugin])),
		).rejects.toThrow("Or a PyPI platform tag: manylinux_2_28_x86_64");
	});
});

/* -------------------------------------------------------------------------- */

const options: BundleContext = {
	ecosystems: npmRun,
	allVersions: false,
	includePrerelease: false,
	concurrency: 10,
	registryFallback: false,
	layout: "per-spec",
	outDir: "./out",
	dryRun: false,
	verifyIntegrity: true,
	force: false,
	toolVersion: "1.0.0",
};

const result = (overrides: Partial<BundleResult> = {}): BundleResult => ({
	resolution: {
		roots: [
			{
				spec: {
					name: "react",
					selector: { _tag: "Exact", version: "18.2.0" },
					raw: "react@18.2.0",
				},
				ecosystem: "npm",
				versions: ["18.2.0"],
				closures: new Map([["18.2.0", ["npm:react@18.2.0", "npm:loose-envify@1.4.0"]]]),
				closure: ["npm:react@18.2.0", "npm:loose-envify@1.4.0"],
			},
		],
		packages: [
			{
				ecosystem: "npm",
				name: "react",
				version: "18.2.0",
				manifest: {
					name: "react",
					version: "18.2.0",
					edges: [],
					metadata: {},
					dists: [reactDist],
				},
				registry: "https://registry.npmjs.org/",
				reasons: [{ _tag: "Root", spec: "react@18.2.0" }],
			},
		],
		warnings: [],
	},
	artifacts: [
		{ kind: "archive", path: "./out/react-18.2.0.tgz", bytes: 2_500_000, packageCount: 2 },
	],
	downloadedBytes: 2_400_000,
	unverified: [],
	unverifiedFiles: new Map(),
	dryRun: false,
	...overrides,
});

describe("toText", () => {
	it("reports counts, sizes and where the output went", () => {
		const text = toText({
			tty: testTty(),
			result: result(),
			options,
			elapsedMs: 12_000,
			warnings: [],
			quiet: false,
		});
		expect(text).toContain("Done in 12s");
		expect(text).toContain("1 package");
		expect(text).toContain("2.4 MB downloaded");
		expect(text).toContain("react-18.2.0.tgz");
		expect(text).toContain("./out");
	});

	it("says plainly that a dry run downloaded nothing", () => {
		const text = toText({
			tty: testTty(),
			result: result({ dryRun: true, artifacts: [] }),
			options,
			elapsedMs: 500,
			warnings: [],
			quiet: false,
		});
		expect(text).toContain("Dry run — nothing downloaded");
		expect(text).toContain("react → 18.2.0");
		expect(text).toContain("Re-run without --dry-run");
	});

	it("deduplicates warnings and collapses a long tail", () => {
		const warnings = Array.from({ length: 20 }, (_, i) => `warning ${i}`);
		const text = toText({
			tty: testTty(),
			result: result(),
			options,
			elapsedMs: 1000,
			warnings: [...warnings, ...warnings],
			quiet: false,
		});
		expect(text).toContain("warning 0");
		expect(text).toContain("12 more warning(s)");
	});

	it("says which lockfile pinned the run", () => {
		const text = toText({
			tty: testTty(),
			result: result(),
			options,
			elapsedMs: 1000,
			warnings: [],
			quiet: false,
			pinnedBy: { path: "./pnpm-lock.yaml", format: "pnpm", lockfileVersion: "9.0" },
		});
		expect.soft(text).toContain("pinned by ./pnpm-lock.yaml (pnpm, lockfileVersion 9.0)");
		expect.soft(text).not.toContain("outside the lockfile");
	});

	it("says how many specs the lockfile does not pin", () => {
		const text = toText({
			tty: testTty(),
			result: result(),
			options,
			elapsedMs: 1000,
			warnings: [],
			quiet: false,
			pinnedBy: {
				path: "./pnpm-lock.yaml",
				format: "pnpm",
				lockfileVersion: "9.0",
				unpinnedSpecs: 2,
			},
		});
		expect(text).toContain("2 specs resolved fresh, outside the lockfile");
	});

	it("says nothing about lockfiles when none was involved", () => {
		const text = toText({
			tty: testTty(),
			result: result(),
			options,
			elapsedMs: 1000,
			warnings: [],
			quiet: false,
		});
		expect(text).not.toContain("pinned by");
	});

	it("flags packages that could not be verified", () => {
		const text = toText({
			tty: testTty(),
			result: result({ unverified: ["npm:react@18.2.0"] }),
			options,
			elapsedMs: 1000,
			warnings: [],
			quiet: false,
		});
		expect(text).toContain("1 package had at least one file without a supported checksum.");
	});
});

describe("equivalentCommand", () => {
	const echo = {
		specs: [],
		file: "./package.json",
		layout: "per-spec",
		outDir: ".",
		platforms: "all",
		allVersions: false,
		includePrerelease: false,
		verify: true,
	} as const;

	// `detect` reproduces whatever sits beside the package.json *there*, which is
	// not necessarily what pinned this run. The path is the reproducible answer.
	it("echoes the lockfile as a path, never as detect", () => {
		expect(equivalentCommand({ ...echo, lockfile: "./pnpm-lock.yaml" }, testTty())).toBe(
			"packall --file ./package.json --lockfile ./pnpm-lock.yaml",
		);
	});

	// A run that declined the lockfile has to keep declining it, or the
	// reproduction silently picks it back up.
	it("echoes --lockfile off when detection ran and pinned nothing", () => {
		expect(equivalentCommand({ ...echo, skipLockfile: true }, testTty())).toBe(
			"packall --file ./package.json --lockfile off",
		);
	});

	it.each([
		["-release", "--archive-name=-release"],
		["--", "--archive-name=--"],
		["release", "--archive-name release"],
	])("preserves the archive name %s when rerunning", (archiveName, argument) => {
		expect(equivalentCommand({ ...echo, layout: "single", archiveName }, testTty())).toBe(
			`packall --file ./package.json --layout single ${argument}`,
		);
	});

	it.each([
		{ specs: ["demo@`echo FAKE`"] },
		{ specFiles: ["./$FAKE config"] },
		{ file: "./it's $FAKE" },
		{ lockfile: "./%FAKE%/lock" },
		{ outDir: "./!FAKE!" },
		{ archiveName: 'a"b' },
		{ platforms: "a\nb" },
		{ forceSpecs: ["a", "b”c"] },
		{ registries: ["https://mirror.example/$(echo FAKE)"] },
		{ registries: ["https://user:$FAKE@mirror.example/"] },
		{ ecosystemFlags: ["--mirror", "a\\\\b"] },
		{ outDir: "~/files" },
	])("withholds the entire command for %j", (changes) => {
		expect(equivalentCommand({ ...echo, ...changes }, testTty())).toBe("");
	});

	it("leaves the flag off when --file was the lockfile itself", () => {
		expect(equivalentCommand({ ...echo, file: "./pnpm-lock.yaml" }, testTty())).toBe(
			"packall --file ./pnpm-lock.yaml",
		);
	});

	// Positionally, `-name` would be read as an option, so pasting the line back
	// would not reproduce the run.
	it("passes a spec that starts with - through --spec=", () => {
		expect(
			equivalentCommand(
				{ ...echo, file: undefined, specs: ["-name@latest", "react@18.2.0"] },
				testTty(),
			),
		).toBe("packall --spec=-name@latest --spec=react@18.2.0");
	});

	it("keeps a subcommand name ahead of the following package on replay", () => {
		expect(
			equivalentCommand({ ...echo, file: undefined, specs: ["config", "lodash"] }, testTty()),
		).toBe("packall --spec=config --spec=lodash");
	});

	it("echoes each experimental feature first, ahead of --ecosystem", () => {
		expect(
			equivalentCommand(
				{
					...echo,
					file: undefined,
					ecosystem: "pypi",
					specs: ["requests==2.32.3"],
					experimental: ["pypi"],
				},
				testTty(),
			),
		).toBe("packall --experimental pypi --ecosystem pypi requests==2.32.3");
	});

	it("echoes each --spec-file as its path, after the specs that were typed", () => {
		expect(
			equivalentCommand(
				{
					...echo,
					file: undefined,
					specs: ["ms@2.1.3"],
					specFiles: ["./approved.txt", "./extra.txt"],
				},
				testTty(),
			),
		).toBe("packall ms@2.1.3 --spec-file ./approved.txt --spec-file ./extra.txt");
	});

	it("echoes every --registry as it was typed, and --registry-fallback", () => {
		expect(
			equivalentCommand(
				{
					...echo,
					file: undefined,
					specs: ["ms@2.1.3"],
					registries: ["https://mirror.example", "npm:*=https://other.example"],
					registryFallback: true,
				},
				testTty(),
			),
		).toBe(
			'packall ms@2.1.3 --registry "https://mirror.example" ' +
				'--registry "npm:*=https://other.example" --registry-fallback',
		);
	});

	it("echoes --spec-file beside --file", () => {
		expect(
			equivalentCommand(
				{ ...echo, specFiles: ["./approved.txt"], skipLockfile: true },
				testTty(),
			),
		).toBe("packall --spec-file ./approved.txt --file ./package.json --lockfile off");
	});
});

describe("toJson", () => {
	it("lists the features --experimental enabled, and none by default", () => {
		const enabled = toJson(result(), options, 12_000, [], undefined, ["pypi"]);

		expect.soft(JSON.parse(toJson(result(), options, 12_000)).experimental).toEqual([]);
		expect.soft(JSON.parse(enabled).experimental).toEqual(["pypi"]);
	});

	it("emits a stable, parseable shape", () => {
		const parsed = JSON.parse(toJson(result(), options, 12_000));
		expect(parsed.ok).toBe(true);
		expect(parsed.layout).toBe("per-spec");
		expect(parsed.totals).toEqual({
			packages: 1,
			downloadedBytes: 2_400_000,
			artifacts: 1,
			artifactBytes: 2_500_000,
		});
		expect(parsed.roots[0]).toEqual({
			ecosystem: "npm",
			name: "react",
			raw: "react@18.2.0",
			versions: ["18.2.0"],
			closureSize: 2,
		});
		expect(parsed.packages[0].integrity).toBe("sha512-abc");
	});

	it.each([
		["a run", result({ sizes: new Map([["npm:react@18.2.0", [2_400_000]]]) }), 2_400_000],
		["a dry run", result({ dryRun: true, artifacts: [], downloadedBytes: 0 }), undefined],
	])("lists each package's files in %s, beside its tarball and integrity", (_, run, bytes) => {
		const parsed = JSON.parse(toJson(run, options, 12_000));

		expect(parsed.packages).toStrictEqual([
			{
				ecosystem: "npm",
				name: "react",
				version: "18.2.0",
				integrity: "sha512-abc",
				tarball: "https://r/react.tgz",
				files: [
					{
						filename: "react-18.2.0.tgz",
						path: "react/-/react-18.2.0.tgz",
						url: "https://r/react.tgz",
						integrity: "sha512-abc",
						...(bytes === undefined ? {} : { bytes }),
					},
				],
			},
		]);
	});

	it.each([
		["https://user:secret@r/react.tgz", "https://r/react.tgz"],
		["https://user:secret@[r/react.tgz", "<redacted>"],
	])(
		"writes a file's url %s as %s, and leaves the legacy tarball as advertised",
		(tarball, url) => {
			const run = result({
				resolution: resolutionOf([
					{
						ecosystem: "npm",
						name: "react",
						version: "18.2.0",
						manifest: {
							name: "react",
							version: "18.2.0",
							edges: [],
							metadata: {},
							dists: [{ ...reactDist, tarball }],
						},
						registry: "https://registry.npmjs.org/",
						reasons: [{ _tag: "Root", spec: "react@18.2.0" }],
					},
				]),
			});
			const [pkg] = JSON.parse(toJson(run, options, 12_000)).packages;

			expect.soft(pkg.files[0].url).toBe(url);
			expect.soft(pkg.tarball).toBe(tarball);
		},
	);

	it.each([
		[false, "default"],
		[true, "explicit"],
	])("reports thresholdGiven %s as the threshold's source %s", (thresholdGiven, source) => {
		const base = result();
		const run = result({
			resolution: {
				...base.resolution,
				platformFiles: {
					files: 2,
					bytes: 300_000_000,
					exactBytes: 300_000_000,
					exact: true,
					complete: true,
					bounded: [],
					unknown: 0,
					ecosystems: ["npm"],
					platforms: [],
					threshold: 250,
					thresholdGiven,
					exceeded: true,
				},
			},
		});

		expect(JSON.parse(toJson(run, options, 12_000)).platformFiles.threshold).toStrictEqual({
			mb: 250,
			source,
		});
	});

	it("lists unverified packages as the run prints them, not by key", () => {
		const parsed = JSON.parse(
			toJson(result({ unverified: ["npm:react@18.2.0"] }), options, 12_000),
		);
		expect(parsed.unverified).toEqual(["react@18.2.0"]);
	});

	it("records a package once with the count of files lacking a supported checksum", () => {
		const wheel: NpmDist = {
			...reactDist,
			tarball: "https://r/react.whl",
			filename: "react-18.2.0.whl",
		};
		const several = result({
			resolution: resolutionOf([
				{
					ecosystem: "npm",
					name: "react",
					version: "18.2.0",
					manifest: {
						name: "react",
						version: "18.2.0",
						edges: [],
						metadata: {},
						dists: [reactDist, wheel],
					},
					registry: "https://registry.npmjs.org/",
					reasons: [{ _tag: "Root", spec: "react@18.2.0" }],
				},
			]),
			unverified: ["npm:react@18.2.0"],
			unverifiedFiles: new Map([["npm:react@18.2.0", 1]]),
		});
		const parsed = JSON.parse(toJson(several, options, 12_000));

		expect.soft(parsed.packages).toEqual([
			{
				ecosystem: "npm",
				name: "react",
				version: "18.2.0",
				integrity: null,
				tarball: null,
				files: [
					expect.objectContaining({
						url: "https://r/react.tgz",
						integrity: "sha512-abc",
					}),
					expect.objectContaining({
						url: "https://r/react.whl",
						integrity: "sha512-abc",
					}),
				],
			},
		]);
		expect.soft(parsed.totals.packages).toBe(1);
		expect.soft(parsed.unverified).toEqual(["react@18.2.0 (1/2)"]);
	});
});

describe("formatError", () => {
	it("turns a tag into a readable prefix and keeps the message", () => {
		class RegistryUnreachableError extends Error {
			readonly _tag = "RegistryUnreachableError";
		}
		expect(formatError(new RegistryUnreachableError("cannot reach host"))).toBe(
			"Registry unreachable: cannot reach host",
		);
	});

	// Regression: this printed "Output: Output error at /out: ...".
	it("does not restate a prefix the message already opens with", () => {
		class OutputError extends Error {
			readonly _tag = "OutputError";
		}
		expect(formatError(new OutputError("Output error at /out: directory not empty"))).toBe(
			"Output error at /out: directory not empty",
		);
	});

	it("prefixes the command's own input errors with Input", () => {
		expect(formatError(new InputError("Nothing to bundle."))).toBe("Input: Nothing to bundle.");
	});

	it("handles a plain error", () => {
		expect(formatError(new Error("boom"))).toBe("Error: boom");
	});

	it("handles a thrown non-error", () => {
		expect(formatError("just a string")).toBe("Error: just a string");
	});
});

describe("availablePlatforms", () => {
	it("expands each os across each cpu the package declares", () => {
		expect(
			availablePlatforms(
				resolutionOf([resolvedPackage("bin", ["linux", "win32"], ["x64", "arm64"])]),
			),
		).toEqual(["linux-arm64", "linux-x64", "win32-arm64", "win32-x64"]);
	});

	it("ignores packages that declare no platform at all", () => {
		expect(availablePlatforms(resolutionOf([resolvedPackage("plain")]))).toEqual([]);
	});

	// A package saying "not win32" says nothing about what exists to choose from.
	it("skips negations and wildcards", () => {
		expect(
			availablePlatforms(
				resolutionOf([resolvedPackage("x", ["!win32", "linux"], ["any", "x64"])]),
			),
		).toEqual(["linux-x64"]);
	});

	it("falls back to the bare os when no cpu is declared", () => {
		expect(availablePlatforms(resolutionOf([resolvedPackage("x", ["darwin"])]))).toEqual([
			"darwin",
		]);
	});
});

describe("relativeToCwd", () => {
	// Built from the real cwd rather than string literals, so the test is
	// correct on both path separators without escaping anything.
	const cwd = process.cwd();

	it("shortens a path inside the working directory", () => {
		expect(relativeToCwd(join(cwd, "temp"), testTty(cwd))).toBe("./temp");
	});

	it("normalises separators so the line pastes into any shell", () => {
		expect(relativeToCwd(join(cwd, "out", "bundles"), testTty(cwd))).toBe("./out/bundles");
	});

	it("renders the working directory itself as .", () => {
		expect(relativeToCwd(cwd, testTty(cwd))).toBe(".");
	});

	// A ../../.. chain is longer than what it replaces and depends on where you
	// happen to run it, so an absolute path is the better answer.
	it("leaves a path outside the working directory absolute", () => {
		const outside = resolve(cwd, "..", "elsewhere", "out");
		expect(relativeToCwd(outside, testTty(cwd))).toBe(outside);
	});

	it("passes a relative path through untouched", () => {
		expect(relativeToCwd("./temp", testTty(cwd))).toBe("./temp");
	});
});

describe("parseForce", () => {
	const none = Option.none<boolean>();

	it("defaults to prompting when nothing is given", () => {
		expect(parseForce(none, [])).toEqual({ global: "prompt", specs: [] });
	});

	it("reads --force as replace everything", () => {
		expect(parseForce(Option.some(true), []).global).toBe("all");
	});

	it("reads --no-force as refuse", () => {
		expect(parseForce(Option.some(false), []).global).toBe("none");
	});

	// The distinction Flag.optional exists to preserve: without it, absent and
	// --no-force would both be false, turning the safe default into a refusal.
	it("does not treat absent as --no-force", () => {
		expect(parseForce(none, []).global).not.toBe(parseForce(Option.some(false), []).global);
	});

	it("splits named specs on commas or whitespace", () => {
		expect(parseForce(none, ["tsdown, esbuild@0.21.5"]).specs).toEqual([
			"tsdown",
			"esbuild@0.21.5",
		]);
	});

	// No value is reserved, so packages genuinely called prompt/true/false --
	// all three exist on npm -- can be named.
	it.each(["prompt", "true", "false"])("treats %s as a package name", (name) => {
		expect(parseForce(none, [name]).specs).toEqual([name]);
	});

	// The two compose rather than one overriding the other.
	it("keeps --no-force alongside named specs", () => {
		expect(parseForce(Option.some(false), ["tsdown"])).toEqual({
			global: "none",
			specs: ["tsdown"],
		});
	});
});

describe("parseLockfilePolicy", () => {
	it("defaults the bare word to detection", () => {
		expect(parseLockfilePolicy("detect", npm)).toEqual({ _tag: "Detect" });
	});

	it.each(["off", "false", "none"])("reads %s as never looking", (value) => {
		expect(parseLockfilePolicy(value, npm)).toEqual({ _tag: "Off" });
	});

	it.each(["npm", "pnpm", "bun"])("reads %s as requiring that manager's file", (value) => {
		expect(parseLockfilePolicy(value, npm)).toEqual({ _tag: "Manager", format: value });
	});

	it("is case- and whitespace-insensitive about its keywords", () => {
		expect(parseLockfilePolicy("  PNPM ", npm)).toEqual({ _tag: "Manager", format: "pnpm" });
	});

	// Anything unrecognised is a path, so a lockfile kept somewhere unusual needs
	// no extra flag.
	it("treats anything else as a path, preserving its case", () => {
		expect(parseLockfilePolicy("./ci/Locked.json", npm)).toEqual({
			_tag: "Path",
			path: "./ci/Locked.json",
		});
	});
});

describe("a command under its own name", () => {
	const echo = {
		specs: ["ms@2.1.3"],
		layout: "per-spec",
		outDir: ".",
		platforms: "all",
		allVersions: false,
		includePrerelease: false,
		verify: true,
	} as const;

	it.each([
		[{ lockfile: "./$FAKE lock" }, "reported lockfile"],
		[{ skipLockfile: true }, "--lockfile off"],
	] as const)("keeps the lockfile choice when omitting both commands for %j", (pin, hint) => {
		const text = toText({
			tty: testTty(),
			result: result({ dryRun: true, artifacts: [] }),
			options,
			elapsedMs: 500,
			warnings: [],
			quiet: false,
			echo: {
				...echo,
				...pin,
				program: "npmb",
				companion: { program: "packall", ecosystem: "npm" },
				ecosystemFlags: ["--npmrc", "./$FAKE config"],
			},
		});
		expect(text).not.toMatch(/^    (npmb|packall) /m);
		expect(text).not.toContain("$FAKE");
		expect(text).toContain("without --dry-run");
		expect(text).toContain(hint);
	});

	const dryRun = (
		program: string | undefined,
		specFiles?: ReadonlyArray<string>,
	): ReadonlyArray<string> =>
		toText({
			tty: testTty(),
			result: result({ dryRun: true, artifacts: [] }),
			options,
			elapsedMs: 500,
			warnings: [],
			quiet: false,
			echo: {
				...echo,
				program,
				companion:
					program === "npmb" ? { program: "packall", ecosystem: "npm" } : undefined,
				specFiles,
			},
		})
			.split("\n")
			.filter((line) => line.includes("ms@2.1.3"))
			.map((line) => line.trim());

	it("echoes the companion of an experimental command with the flag that enables it", () => {
		const lines = toText({
			tty: testTty(),
			result: result({ dryRun: true, artifacts: [] }),
			options,
			elapsedMs: 500,
			warnings: [],
			quiet: false,
			echo: {
				...echo,
				program: "pypib",
				companion: { program: "packall", ecosystem: "pypi", experimental: ["pypi"] },
			},
		})
			.split("\n")
			.filter((line) => line.includes("ms@2.1.3"))
			.map((line) => line.trim());

		expect(lines).toEqual([
			"pypib ms@2.1.3",
			"packall --experimental pypi --ecosystem pypi ms@2.1.3",
		]);
	});

	it("echoes npmb as typed, then as the packall command it equals", () => {
		expect(dryRun("npmb")).toEqual(["npmb ms@2.1.3", "packall --ecosystem npm ms@2.1.3"]);
	});

	it("echoes --spec-file under both names", () => {
		expect(dryRun("npmb", ["./approved.txt"])).toEqual([
			"npmb ms@2.1.3 --spec-file ./approved.txt",
			"packall --ecosystem npm ms@2.1.3 --spec-file ./approved.txt",
		]);
	});

	it.each(["packall", undefined])("echoes packall once (%s)", (program) => {
		expect(dryRun(program)).toEqual(["packall ms@2.1.3"]);
	});
});

describe("collectInput", () => {
	// A `Config` built by hand, as it was before a command carried its name.
	const config: Config = {
		specs: [],
		ecosystem: Option.none(),
		specFile: [],
		file: Option.none(),
		prod: false,
		lockfile: "detect",
		out: ".",
		layout: Option.none(),
		layoutThreshold: Option.none(),
		archiveName: Option.none(),
		allVersions: false,
		maxVersions: Option.none(),
		includePrerelease: false,
		ecosystemFlags: {
			npm: { optional: true, peer: true, registries: [], rewriteTarballHost: false },
		},
		platform: [],
		platformThreshold: Option.none(),
		registry: [],
		registryFallback: false,
		timeout: 10_000,
		retries: 3,
		concurrency: 10,
		dryRun: false,
		verify: true,
		force: Option.none(),
		forceSpec: [],
		printAbsolutePath: false,
		json: false,
		quiet: false,
		interactive: false,
		yes: false,
	};

	const files: Readonly<Record<string, string>> = {
		"approved.txt": "react@18.2.0\nlodash # the good one\n",
		"extra.txt": "ms@2.1.3\nreact@18.2.0\n",
		"malformed.txt": "BAD NAME\n",
		"requirements.txt": "requests==2.32.3\nidna>=3\n",
		"pyproject.toml": '[tool.poetry.dependencies]\nrequests = "^2.31"\n',
		"settings.toml": "[server]\nport = 1\n",
		"markers.txt":
			"requests>=2; sys_platform == 'linux'\nrequests>=2; sys_platform == 'win32'\n",
		"package-lock.json": JSON.stringify({
			lockfileVersion: 3,
			packages: {
				"": { dependencies: { react: "^18.0.0" } },
				"node_modules/react": { version: "18.2.0", resolved: "https://r/react.tgz" },
			},
		}),
	};

	const fileSystem = FileSystem.layerNoop({
		exists: (path) => Effect.succeed(path in files),
		readFileString: (path) => Effect.succeed(files[path] ?? ""),
	});

	const collect = (input: Config, ecosystems = npmRun) =>
		collectInput(input, false, ecosystems, [npmPlugin, pypiPlugin]).pipe(
			Effect.provide(
				Layer.mergeAll(NodeServices.layer, Layer.succeed(Tty)(testTty()), fileSystem),
			),
			Effect.runPromise,
		);

	const npmb = { name: "npmb", ecosystem: "npm" } as const;

	it("reads a config with no program as a packall run", async () => {
		const input = await collect({ ...config, specs: ["ms@2.1.3"] });
		expect(input.specs.map((spec) => spec.name)).toEqual(["ms"]);

		await expect(collect(config)).rejects.toThrow("packall --file package.json");
	});

	it("names the program it was given", async () => {
		await expect(collect({ ...config, program: npmb })).rejects.toThrow(
			"npmb --file package.json",
		);
	});

	it("reads every --spec-file after the typed specs, each spec once", async () => {
		const input = await collect({
			...config,
			specs: ["ms@2.1.3"],
			specFile: ["approved.txt", "extra.txt"],
		});
		expect
			.soft(input.specs.map((spec) => spec.raw))
			.toEqual(["ms@2.1.3", "react@18.2.0", "lodash"]);
		expect.soft(input.typed.map((spec) => spec.raw)).toEqual(["ms@2.1.3"]);
	});

	it("refuses a spec list given to --file, and names --spec-file as it was typed", async () => {
		const refused = collect({ ...config, file: Option.some("approved.txt"), program: npmb });
		await expect(refused).rejects.toThrow("npmb --spec-file approved.txt");
	});

	it("keeps typed and listed specs beside a lockfile, apart from what it pins", async () => {
		const input = await collect({
			...config,
			specs: ["ms@2.1.3"],
			specFile: ["approved.txt"],
			file: Option.some("package-lock.json"),
		});
		expect
			.soft(input.specs.map((spec) => spec.raw))
			.toEqual(["ms@2.1.3", "react@18.2.0", "lodash"]);
		expect.soft(input.lockfile?.roots.map((root) => root.name)).toEqual(["react"]);
	});

	it("keeps two of a file's requirements that differ only in their markers", async () => {
		const pypi = new PypiEcosystem();
		const input = await collect(
			{ ...config, file: Option.some("markers.txt") },
			makeEcosystems(pypi, [npm]),
		);

		expect(input.specs.map((spec) => spec.condition)).toEqual([
			"sys_platform == 'linux'",
			"sys_platform == 'win32'",
		]);
	});

	it("leaves a lockfile on its own with no specs to resolve", async () => {
		const input = await collect({ ...config, file: Option.some("package-lock.json") });
		expect.soft(input.specs).toEqual([]);
		expect.soft(input.lockfile?.roots.map((root) => root.name)).toEqual(["react"]);
	});

	it.each([
		["requirements.txt", true],
		["pyproject.toml", true],
		["settings.toml", false],
		["approved.txt", false],
		["extra.txt", false],
	])("refuses %s under npm, naming PyPI where PyPI reads it: %j", async (file, named) => {
		const message = await collect(
			{ ...config, file: Option.some(file) },
			makeEcosystems(npm, [new PypiEcosystem()]),
		).then(
			() => "",
			(error: Error) => error.message,
		);
		const hint = `Bundle it as a PyPI file:  packall -e pypi --file ${file}, or pypib --file ${file}`;

		expect.soft(message).toContain(`packall --spec-file ${file}`);
		expect.soft(message.includes(hint)).toBe(named);
		expect.soft(message.includes("PyPI")).toBe(named);
	});

	it("reports a fault in a spec file the run can use", async () => {
		await expect(collect({ ...config, specFile: ["malformed.txt"] })).rejects.toThrow(
			"BAD NAME (line 1)",
		);
	});
});

describe("importerPath", () => {
	const cwd = process.cwd();

	it("is . when the lockfile is a sibling", () => {
		expect(importerPath(cwd, cwd, nodePath)).toBe(".");
	});

	// The lockfile formats spell workspace keys POSIX-style whatever wrote them.
	it("normalises separators for a nested workspace member", () => {
		expect(importerPath(cwd, join(cwd, "packages", "core"), nodePath)).toBe("packages/core");
	});
});

describe("lockfileCandidates", () => {
	// Without this a monorepo package.json never finds anything: the lockfile
	// that pins it lives at the repository root.
	it("walks up the tree, nearest level first", () => {
		const found = candidatePathsAt({ _tag: "Manager", format: "pnpm" });
		expect(found.slice(0, 3)).toEqual([
			"/repo/packages/core/pnpm-lock.yaml @.",
			"/repo/packages/pnpm-lock.yaml @core",
			"/repo/pnpm-lock.yaml @packages/core",
		]);
	});

	// The importer is what stops a root lockfile bundling every sibling's
	// dependencies along with the one that was asked for.
	it("records how to get back down to the package that went looking", () => {
		const root = lockfileCandidates(
			{ _tag: "Manager", format: "bun" },
			"/repo/packages/core",
			nodePath,
			npm,
		).find((candidate) => candidate.path.replace(/\\/g, "/") === "/repo/bun.lock");
		expect(root?.importer).toBe("packages/core");
	});

	it("considers every supported name at each level", () => {
		expect(candidatePathsAt({ _tag: "Detect" }, "/repo").slice(0, 4)).toEqual([
			"/repo/package-lock.json @.",
			"/repo/npm-shrinkwrap.json @.",
			"/repo/pnpm-lock.yaml @.",
			"/repo/bun.lock @.",
		]);
	});

	it("considers only that manager's names when one is named", () => {
		expect(candidatePathsAt({ _tag: "Manager", format: "npm" }, "/repo").slice(0, 2)).toEqual([
			"/repo/package-lock.json @.",
			"/repo/npm-shrinkwrap.json @.",
		]);
	});

	it("stops at the filesystem root rather than walking forever", () => {
		const found = lockfileCandidates(
			{ _tag: "Manager", format: "bun" },
			"/repo/packages/core",
			nodePath,
			npm,
		);
		expect(found.length).toBeLessThanOrEqual(12);
		expect(found.at(-1)?.path.replace(/\\/g, "/")).toMatch(/^\/(bun\.lock)?$|bun\.lock$/);
	});

	it("looks at nothing when switched off", () => {
		expect(candidatePathsAt({ _tag: "Off" })).toEqual([]);
	});

	it("names no tool for an explicit path, which has not been read yet", () => {
		const [candidate] = lockfileCandidates(
			{ _tag: "Path", path: "/repo/pnpm-lock.yaml" },
			"/repo",
			nodePath,
			npm,
		);
		expect(candidate?.format).toBeUndefined();
	});

	it("uses an explicit path as given, scoped to the package that asked", () => {
		expect(candidatePathsAt({ _tag: "Path", path: "/repo/pnpm-lock.yaml" })).toEqual([
			"/repo/pnpm-lock.yaml @packages/core",
		]);
	});
});
