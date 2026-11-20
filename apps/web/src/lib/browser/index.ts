import * as Cause from "effect/Cause";
import { CliError, Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import type { IFileSystem } from "just-bash/browser";

import { bundleCommand, FailureReporter, VERSION } from "@packall/cli";
import type { ValueOf } from "@packall/core";
import { newIssueUrl } from "@/lib/new-issue-url";
import { layerArchiver } from "./archiver.js";
import type { ConsoleOptions } from "./console.js";
import { layerConsole, layerStdio, layerTty } from "./console.js";
import { layerCrypto } from "./crypto.js";
import type { FileSystemOptions } from "./file-system.js";
import { layerFileSystem } from "./file-system.js";
import { layerPath } from "./path.js";
import type { TerminalInput } from "./services.js";
import { layerChildProcessSpawner, layerNpmrc, layerTerminal, layerTransport } from "./services.js";

export type { Writer } from "./console.js";
export { CAPACITY_BYTES } from "./file-system.js";
export { HOME, relativeToHome, resolveFromHome, ROOT_MARK, shortenHome } from "./path.js";
export type { InputSink, TerminalInput, TerminalKey } from "./services.js";

export type RunOptions = ConsoleOptions &
	FileSystemOptions & {
		/** The terminal's filesystem. The command reads and writes this tree and no other. */
		readonly fileSystem: IFileSystem;
		/** Rows on the screen, beside the columns `ConsoleOptions` already carries. */
		readonly rows: number;
		/** The keyboard, which a prompt borrows for as long as it is on screen. */
		readonly input: TerminalInput;
		/** Abandons the run — Ctrl-C at the terminal, or the page navigating away. */
		readonly signal?: AbortSignal | undefined;
	};

/**
 * How a run ended, as far as the caller has to care.
 *
 * A command that failed still *completed*: it reported its own failure in the
 * CLI's vocabulary, which is a finished run whose outcome was an error.
 * Interruption is the one ending nothing was printed for, so it is the one the
 * terminal has to distinguish.
 */
export const RunOutcome = {
	Completed: "completed",
	Interrupted: "interrupted",
} as const;

export type RunOutcome = ValueOf<typeof RunOutcome>;

export type RunResult = {
	readonly outcome: RunOutcome;
	/**
	 * What a shell would report as `$?`.
	 *
	 * Taken from the CLI itself wherever it has an opinion — `Tty.exit` is what
	 * the handler calls, and the framework's own `--help` path exits zero —
	 * rather than being decided out here. `packall … || echo failed` should
	 * behave the same in this terminal as in a real one, and the only way to be
	 * sure of that is to not invent the number.
	 */
	readonly exitCode: number;
	/**
	 * Whether `packall` itself ran. False when the framework answered the
	 * command line first — `--help`, `--version`, `--completions`, or a usage
	 * error — and nothing was bundled.
	 */
	readonly hasRun: boolean;
	/** Why the run failed. Absent when it did not fail, or when nothing said why. */
	readonly failure?: RunFailure | undefined;
};

/**
 * Why a run failed, as far as analytics may know: the failing error's `_tag`,
 * never its message.
 *
 * `handled` is false for a failure that escaped the command, which printed
 * nothing of its own.
 */
export type RunFailure =
	| { readonly handled: true; readonly tag: string | undefined }
	| { readonly handled: false };

/** Killed by SIGINT, which is what Ctrl-C is. */
const INTERRUPTED = 130;

/** A usage error: the framework has already printed the help and the reason. */
const MISUSED = 1;

/**
 * Every service the command needs, in its browser form.
 *
 * `Path` is posix, which is correct for a filesystem that is posix. It
 * resolves against the shell's `cwd`, so `--out ./bundles` lands beside
 * whatever you were looking at rather than at a virtual root.
 */
const layers = (options: RunOptions) => {
	const path = layerPath(() => options.cwd);

	return Layer.mergeAll(
		path,
		layerFileSystem(options.fileSystem, { cwd: options.cwd, onWrite: options.onWrite }),
		layerCrypto,
		layerArchiver,
		layerTransport,
		layerTerminal({
			write: options.write,
			columns: options.columns,
			rows: options.rows,
			input: options.input,
		}),
		layerChildProcessSpawner,
		layerNpmrc,
		layerStdio(options),
		layerConsole(options),
		layerTty(options).pipe(Layer.provide(path)),
	);
};

/** The error's own `_tag`, or `undefined` when it carries none. */
const tagOf = (error: unknown): string | undefined => {
	if (typeof error !== "object" || error === null || !("_tag" in error)) return undefined;
	return typeof error._tag === "string" ? error._tag : undefined;
};

/**
 * Runs `packall` with the given arguments.
 *
 * The arguments are an array exactly as a shell would have split them — which
 * here they literally were, by `just-bash` — and they go to `Command.runWith`,
 * the same entry point `bin.js` uses minus the part that reads them from a
 * process.
 */
export const run = async (options: RunOptions): Promise<RunResult> => {
	let requestedExitCode = 0;
	let hasRun = false;
	let failure: RunFailure | undefined;

	// Runs just before the handler, which the framework's own answers never
	// reach, so it tells a bundle from a help screen without reading argv.
	const command = Command.provideEffectDiscard(
		bundleCommand,
		Effect.sync(() => {
			hasRun = true;
		}),
	);

	const exit = await Effect.runPromiseExit(
		Command.runWith(command, { version: VERSION })(options.args).pipe(
			Effect.provide(layers({ ...options, onExit: (code) => (requestedExitCode = code) })),
			// Keeps the tag and lets go of the error, so its message goes no further.
			Effect.provideService(FailureReporter, (error) => {
				failure = { handled: true, tag: tagOf(error) };
			}),
		),
		{ signal: options.signal },
	);

	if (Exit.isSuccess(exit)) {
		return { outcome: RunOutcome.Completed, exitCode: requestedExitCode, hasRun, failure };
	}

	// Ctrl-C, and nothing to report: the run ended because somebody ended it.
	if (Cause.hasInterrupts(exit.cause)) {
		return { outcome: RunOutcome.Interrupted, exitCode: INTERRUPTED, hasRun };
	}

	// `--help` and a bad flag both arrive here as *failures*, having already
	// printed everything they had to say: `runWith` renders the help through
	// `Console` and then re-fails with the same `ShowHelp` value so the caller
	// can choose an exit code. Printing the cause as well is what put a second
	// copy of the help on screen — verified against the Node build, where
	// `--help` writes 45 lines to stdout, nothing to stderr, and exits zero.
	const error = Cause.squash(exit.cause);
	if (CliError.isCliError(error)) {
		return {
			outcome: RunOutcome.Completed,
			exitCode: error._tag === "ShowHelp" ? 0 : MISUSED,
			hasRun,
		};
	}

	// What is left is a failure *before* the handler that the framework had no
	// vocabulary for. Swallowing those was worth exactly one silent, outputless
	// run to discover.
	options.write(`\n${Cause.pretty(exit.cause)}\n`);
	// Only unexpected failures get here: the command prints its own typed
	// errors, which describe the user's setup rather than a fault in packall.
	options.write(
		`\nThis looks like a bug in packall. Report it: ${newIssueUrl({ template: "bug" })}\n`,
	);

	return {
		outcome: RunOutcome.Completed,
		exitCode: MISUSED,
		hasRun,
		failure: { handled: false },
	};
};
