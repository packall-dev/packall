import * as Cause from "effect/Cause";
import { CliError, Command } from "effect/cli";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import type { IFileSystem } from "just-bash/browser";

import type { BundleCommand } from "@packall/cli-core";
import { ExitCode, exitCodeOf, jsonRequested, runCommand } from "@packall/cli-core";
import type { ValueOf } from "@packall/core";
import { layerTransport } from "@packall/host/browser";
import type { Npmrc } from "@packall/npm";
import type { Transport } from "@packall/plugin";
import { newIssueUrl } from "@/lib/new-issue-url";
import { layerArchiver } from "./archiver.js";
import type { ConsoleOptions } from "./console.js";
import { layerConsole, layerStdio, layerTty } from "./console.js";
import type { FileSystemOptions } from "./file-system.js";
import { layerFileSystem } from "./file-system.js";
import { fullGuidance } from "./full-guidance.js";
import { layerPath } from "./path.js";
import type { TerminalInput } from "./services.js";
import { layerChildProcessSpawner, layerNpmrc, layerTerminal } from "./services.js";

export type { Writer } from "./console.js";
export { CAPACITY_BYTES } from "./file-system.js";
export { HOME, relativeToHome, resolveFromHome, ROOT_MARK, shortenHome } from "./path.js";
export type { InputSink, TerminalInput, TerminalKey } from "./services.js";

export type RunnerCommand = BundleCommand<Npmrc | Transport>;

export type RunOptions = ConsoleOptions &
	// `run` answers a full filesystem itself, against the figure the shell gave `just-bash`.
	Omit<FileSystemOptions, "onFull" | "capacityBytes"> & {
		readonly command: RunnerCommand;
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
 * An interrupted run can leave partial files the terminal must not offer for download.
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
	/** Why the run failed. Absent if it did not, or if nothing said why. */
	readonly failure?: RunFailure | undefined;
};

/**
 * Why a run failed: the error's `_tag`, never its message.
 *
 * `handled` is false when the failure escaped the command instead of being
 * reported by it.
 */
export type RunFailure =
	| { readonly handled: true; readonly tag: string | undefined }
	| { readonly handled: false };

/**
 * Every service the command needs, in its browser form.
 *
 * `Path` is posix, which is correct for a filesystem that is posix. It
 * resolves against the shell's `cwd`, so `--out ./bundles` lands beside
 * whatever you were looking at rather than at a virtual root.
 */
const layers = (options: RunOptions & Pick<FileSystemOptions, "onFull">) => {
	const path = layerPath(() => options.cwd);
	const tty = layerTty(options).pipe(Layer.provide(path));

	return Layer.mergeAll(
		path,
		layerFileSystem(options.fileSystem, {
			cwd: options.cwd,
			onWrite: options.onWrite,
			onFull: options.onFull,
		}),
		Digest.layerWebCrypto,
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
		tty,
	);
};

/**
 * Runs `options.command` with the given arguments.
 *
 * `just-bash` splits the command line. The resulting arguments go to
 * `runCommand`, the same entry point the installed commands use.
 */
export const run = async (options: RunOptions): Promise<RunResult> => {
	let requestedExitCode = 0;
	let hasRun = false;
	let failure: RunFailure | undefined;
	let isFull = false;

	// Runs just before the handler, which the framework's own answers never
	// reach, so it tells a bundle from a help screen without reading argv.
	const command = Command.provideEffectDiscard(
		options.command,
		Effect.sync(() => {
			hasRun = true;
		}),
	);

	const exit = await Effect.runPromiseExit(
		runCommand(command, options.args).pipe(
			Effect.provide(
				layers({
					...options,
					onExit: (code, tag) => {
						requestedExitCode = code;
						if (code !== 0) failure = { handled: true, tag };
					},
					onFull: () => (isFull = true),
				}),
			),
		),
		{ signal: options.signal },
	);

	// The command has printed the error it failed with, which during a download
	// names the file it could not write and nothing else. What to do about it
	// follows, unless the run was interrupted or asked for JSON, whose failure
	// document is the last line it writes.
	const isInterrupted = Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause);
	if (isFull && !isInterrupted && !jsonRequested(options.args)) {
		options.write(fullGuidance(options.command.name, options.args));
	}

	if (Exit.isSuccess(exit)) {
		return { outcome: RunOutcome.Completed, exitCode: requestedExitCode, hasRun, failure };
	}

	// The prompt reports closed input itself.
	if (Cause.hasInterrupts(exit.cause)) {
		return { outcome: RunOutcome.Interrupted, exitCode: ExitCode.Interrupted, hasRun };
	}

	// `--help` and a bad flag both arrive here as *failures*, having already
	// printed everything they had to say: `runWith` renders the help through
	// `Console` and then re-fails with the same `ShowHelp` value so the caller
	// can choose an exit code. Printing the cause as well is what put a second
	// copy of the help on screen — verified against the Node build, where
	// `--help` writes 45 lines to stdout, nothing to stderr, and exits zero,
	// and a bad flag exits two. A `ShowHelp` that carries errors is a bad flag.
	const error = Cause.squash(exit.cause);
	if (CliError.isCliError(error)) {
		return { outcome: RunOutcome.Completed, exitCode: exitCodeOf(error), hasRun };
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
		exitCode: ExitCode.Failure,
		hasRun,
		failure: { handled: false },
	};
};
