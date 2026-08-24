/**
 * `packall` and `download`, as commands the shell knows.
 *
 * `just-bash` supplies the shell — the parser, the expansions, the pipelines,
 * `ls`, `cat`, `mkdir`, redirects — and takes host commands through
 * `registerCommand`. So `packall` is not a special case the terminal
 * intercepts before parsing; it is a command in the same table as `wc`, which
 * is why `packall --json > report.json` and `packall --help | head -20` work
 * without anything here knowing about redirects or pipes.
 *
 * Two things are true of a registered command that shape what follows:
 *
 * - **Its result is a value, not a stream.** `execute` returns stdout when it
 *   finishes, which is exactly wrong for a progress line. So stderr is written
 *   straight to the screen as it is produced, and only stdout is returned.
 *   That is not a workaround for the API — it is what the two streams mean.
 * - **Its arguments are already parsed.** Quoting, globbing and variable
 *   expansion happened before `execute` was called, so the array handed to
 *   `Command.runWith` is the array a real shell would have produced.
 */

import type { Command, CommandName, ExecResult, ResolvedCommandContext } from "just-bash/browser";

import { MANIFEST_FILE, README_FILE } from "@packall/core";
import type { TerminalInput, Writer } from "@/lib/browser";
import { HOME, run, RunOutcome } from "@/lib/browser";
import { displayArgv } from "../command";
import type { Artifact } from "./artifacts";
import { createZip } from "./zip";

/**
 * The bash commands this terminal registers, as an allow-list.
 *
 * `just-bash` ships about eighty and offers all of them by default. Most earn
 * their place here — a shell whose `find` or `jq` is missing is a demo of a
 * shell — so this is not minimalism. It removes three specific kinds of thing:
 *
 * - **What cannot work.** `gzip`, `gunzip` and `zcat` are implemented on
 *   `node:zlib`, which does not exist in a browser: they are registered by
 *   default and throw when reached. A command that always fails is worse than
 *   one that was never offered, because the failure looks like a bug in the
 *   page rather than an absence.
 * - **What has no business here.** `html-to-markdown` belongs to a different
 *   product. `bash` and `sh` open a shell inside the shell, which this
 *   session's single queue is not built to nest.
 * - **What blocks the one thread there is.** `sleep` and `timeout` hold the
 *   queue that also draws the prompt and feeds a running command's keystrokes,
 *   so a mistyped `sleep 600` freezes the terminal with no way back in.
 *
 * `curl` is absent by default and stays absent: network access needs a
 * `network` or `fetch` option this shell does not pass. The one thing here that
 * reaches the network is `packall`, which is the point of the page.
 *
 * `whoami` and `hostname` are left out because the prompt answers both on every
 * line.
 */
const BASH_COMMANDS = [
	// Moving about, and moving files.
	"ls",
	"pwd",
	"mkdir",
	"rmdir",
	"rm",
	"cp",
	"mv",
	"touch",
	"ln",
	"readlink",
	"chmod",
	"find",
	"tree",
	"du",
	"stat",
	"basename",
	"dirname",

	// Looking at what a run produced.
	"cat",
	"head",
	"tail",
	"wc",
	"file",
	"diff",
	"od",
	"strings",

	// Text, which is what a pipeline is made of.
	"grep",
	"egrep",
	"fgrep",
	"rg",
	"sed",
	"awk",
	"jq",
	"sort",
	"uniq",
	"comm",
	"cut",
	"paste",
	"join",
	"column",
	"tr",
	"rev",
	"tac",
	"nl",
	"fold",
	"expand",
	"unexpand",
	"split",
	"tee",
	"xargs",
	"base64",

	// Checksums, because verifying a bundle by hand is a reasonable thing to do
	// with one.
	"md5sum",
	"sha1sum",
	"sha256sum",

	// The shell's own furniture.
	"echo",
	"printf",
	"env",
	"printenv",
	"alias",
	"unalias",
	"history",
	"which",
	"help",
	"true",
	"false",
	"clear",
	"seq",
	"expr",
	"date",
	"time",
] as const satisfies ReadonlyArray<CommandName>;

/** The same list, as `Bash` wants it. */
export const bashCommands = (): Array<CommandName> => [...BASH_COMMANDS];

/** Names the CLI answers to. `npmb` is the same tool under its shorter name. */
export const PROGRAMS = ["packall", "npmb"] as const;

/** The one command that exists only here, because only a page can do it. */
export const DOWNLOAD = "download";
const ZIP_OPTION = "--zip";

/**
 * `about` — the tool introducing itself.
 *
 * The page used to open by running `packall --help`, which put sixty lines of
 * flag reference in front of somebody who had not asked a question yet. This
 * is the same output behind a word you would guess, so the terminal opens
 * empty and the help is one command away rather than already spent.
 *
 * It runs the real `--help` rather than printing a copy, for the same reason
 * everything else here does: a copy is a second description of the surface,
 * and second descriptions drift.
 */
export const ABOUT = "about";

export type CommandOptions = {
	/** stderr, straight to the screen. */
	readonly write: Writer;
	readonly columns: () => number;
	readonly rows: () => number;
	/** The keyboard, for as long as the command has a question on the screen. */
	readonly input: TerminalInput;
	/** Records what a finished run produced, for the artifact panel. */
	readonly onArtifacts: (artifacts: ReadonlyArray<Artifact>) => void;
	/** Hands a file to the browser's download machinery. */
	readonly onDownload: (path: string, bytes: Uint8Array) => void;
	/** The signal for the run in progress, so Ctrl-C reaches it. */
	readonly signal: () => AbortSignal | undefined;
};

export const shellCommands = (options: CommandOptions): ReadonlyArray<Command> => [
	...PROGRAMS.map((name) => packallCommand(name, options)),
	{ name: ABOUT, execute: (_args, context) => runPackall(["--help"], context, options) },
	downloadCommand(options),
	...asides,
];

/**
 * Commands that exist to answer the question rather than to do the job.
 *
 * Every one of these is something a person sitting at a prompt types without
 * thinking, and `command not found` is a poor answer to all of them — it says
 * the shell has never heard of `exit`, which is not the interesting fact. The
 * interesting fact is *why* it is not here, and each of these carries it.
 *
 * So they are jokes that happen to be documentation. `sudo` is the one that is
 * only a joke, and it earns the exception by being the single most recognisable
 * line in Unix.
 */
const asides: ReadonlyArray<Command> = [
	// There is no privilege model to escalate within: the whole filesystem is a
	// Map in this tab, and the only thing on the other side of it is the browser.
	...says(
		["sudo", "su", "doas"],
		"user is not in the sudoers file. This incident will be reported.",
		1,
	),

	// People type this. It is a fair thing to type, and it deserves better than
	// "not found" — the honest answer is that the shell has nowhere to exit to.
	//
	// `exit` is deliberately not in this list: it is a shell *builtin*, handled
	// by the interpreter before any registered command is consulted, so an entry
	// for it would never run. It ends the line and leaves the prompt where it
	// was, which is close enough to nothing.
	...says(
		["logout", "quit"],
		"There is nowhere to go: this shell is the page. Close the tab, and the " +
			"filesystem goes with it.",
	),

	// `curl` is genuinely absent — no network config is passed, so `just-bash`
	// never registers it. Saying so is more useful than the shell's own
	// "command not found", because the interesting part is what *does* reach the
	// network here, and that it is exactly one thing.
	...says(
		["curl", "wget"],
		"No network from this shell. `packall` is the one command that reaches out, " +
			"and it talks to the registry and nothing else.",
		1,
	),

	...says(
		["vi", "vim", "nano", "emacs", "ed"],
		"No editor here. Attach a file with the controls below, or write one the " +
			"long way: `echo 'react@18.2.0' > deps.txt`.",
		1,
	),

	{ name: "man", execute: (args) => Promise.resolve(manual(args)) },
	{ name: "sl", execute: () => Promise.resolve(locomotive()) },
];

/** A command that only ever says one thing, on stderr, because it is not a value. */
function says(names: ReadonlyArray<string>, text: string, exitCode = 0): ReadonlyArray<Command> {
	return names.map((name) => ({
		name,
		execute: () => Promise.resolve({ stdout: "", stderr: `${text}\n`, exitCode }),
	}));
}

/**
 * `man`, which has nothing to read but knows where the answer is.
 *
 * Every command here documents itself through `--help`, so the useful reply is
 * a redirection rather than an apology. The no-argument case is real `man`'s
 * own line, because it is funnier for being verbatim.
 */
const manual = (args: ReadonlyArray<string>): ExecResult => {
	const page = args.at(0);
	if (page === undefined) {
		return { stdout: "", stderr: "What manual page do you want?\n", exitCode: 1 };
	}

	return {
		stdout: "",
		stderr: `No manual entry for ${page}. Try \`${page} --help\`.\n`,
		exitCode: 1,
	};
};

/**
 * The joke everyone who has ever mistyped `ls` is owed.
 *
 * Trimmed to seven rows: the original scrolls a train across the screen for
 * several seconds, which on a terminal this size would bury the output above
 * it. The last line is the part that makes it a joke rather than a picture.
 */
const locomotive = (): ExecResult => ({
	stdout: `${LOCOMOTIVE.join("\n")}\n\n(you typed \`sl\`. \`ls\` is one key away.)\n`,
	stderr: "",
	exitCode: 0,
});

const LOCOMOTIVE: ReadonlyArray<string> = [
	"      ====        ________                ___________",
	"  _D _|  |_______/        \\__I_I_____===__|_________|",
	"   |(_)---  |   H\\________/ |   |        =|___ ___|",
	"   /     |  |   H  |  |     |   |         ||_| |_||",
	"  |      |  |   H  |__--------------------| [___] |",
	"  | ________|___H__/__|_____/[][]~\\_______|       |",
	"  |/ |   |-----------I_____I [][] []  D   |=======|__",
];

const packallCommand = (name: string, options: CommandOptions): Command => ({
	name,
	execute: (args, context) => runPackall(args, context, options),
});

const runPackall = async (
	args: ReadonlyArray<string>,
	context: ResolvedCommandContext,
	options: CommandOptions,
): Promise<ExecResult> => {
	let stdout = "";
	const produced: Array<string> = [];

	const result = await run({
		args,
		fileSystem: context.fs,
		cwd: context.cwd,
		columns: options.columns(),
		rows: options.rows(),
		input: options.input,
		write: options.write,
		writeOut: (text) => {
			stdout += text;
		},
		onWrite: (path) => produced.push(path),
		signal: options.signal(),
	});

	// Only a finished run is offered for download. A run that was
	// interrupted halfway leaves a partial tree, and a half-written tarball
	// that looks like a bundle is the worst thing this page could hand
	// somebody — it fails at the far end of an air gap, which is the one
	// place nobody can debug it.
	if (result.outcome === RunOutcome.Completed && produced.length > 0) {
		options.onArtifacts(await describeArtifacts(produced, args, context));
	}

	// `stderr` is empty because it has already been written — see the note at
	// the top. The exit code is the CLI's own, so `$?` and `||` mean here what
	// they mean anywhere.
	return { stdout, stderr: "", exitCode: result.exitCode };
};

/**
 * The two files a bundle carries to describe itself.
 *
 * Written loose beside the tarballs by `--layout dir` and `--layout flat`, and
 * sealed inside the archive by every other layout — so listing them here would
 * make the same run report a different number of artifacts depending on how it
 * was laid out. They are also not what the panel is for: nobody downloads a
 * bundle to get its README.
 */
const SUMMARY_FILES: ReadonlySet<string> = new Set([MANIFEST_FILE, README_FILE]);

// Exported for its own test: the rule about what counts is worth pinning
// without booting a terminal to get at it.
export const describeArtifacts = async (
	paths: ReadonlyArray<string>,
	args: ReadonlyArray<string>,
	context: ResolvedCommandContext,
): Promise<ReadonlyArray<Artifact>> => {
	const command = displayArgv(args);
	const at = new Date();

	// A path that was written and then removed is not an artifact, and a
	// directory is not one either — both are ordinary in a `--layout dir` run,
	// so the list is what still stands as a file when the run finished.
	const stats = await Promise.all(
		paths.map(async (path) => ({
			path,
			info: await context.fs.stat(path).catch(() => undefined),
		})),
	);
	const summaryPaths = stats.flatMap(({ path, info }) =>
		info?.isFile === true && SUMMARY_FILES.has(path.slice(path.lastIndexOf("/") + 1))
			? path
			: [],
	);

	return stats.flatMap(({ path, info }) => {
		if (info === undefined || !info.isFile) return [];
		if (SUMMARY_FILES.has(path.slice(path.lastIndexOf("/") + 1))) return [];

		return { path, summaryPaths, bytes: info.size, command, at };
	});
};

/**
 * `download [--zip <name>] <path>…` — the one thing this terminal can do that a
 * real one cannot, and the reason it exists rather than being left to the
 * panel above.
 *
 * A bundle is only useful once it is off the page, and after a run somebody is
 * already in the terminal looking at what was written. Making them move to a
 * mouse to collect it is the seam this whole page is trying not to have.
 * Unlike the panel, this will download anything you point it at, including
 * files you made yourself — it is `cp` to your downloads folder, not a view of
 * the artifact list.
 */
const downloadCommand = (options: CommandOptions): Command => ({
	name: DOWNLOAD,
	execute: async (args, context) => {
		const archiveName = args.at(0) === ZIP_OPTION ? args.at(1) : undefined;
		const paths = archiveName === undefined ? args : args.slice(2);

		if (paths.length === 0 || (args.at(0) === ZIP_OPTION && archiveName === undefined)) {
			return {
				stdout: "",
				stderr: `${DOWNLOAD}: usage: ${DOWNLOAD} [${ZIP_OPTION} <name>] <path>...\n`,
				exitCode: 2,
			};
		}

		// Every file is read before any of them is handed over, so a `download
		// *.tgz` that names one path wrong reports it rather than saving half
		// the set and then complaining.
		const requested = await Promise.all(
			paths.map(async (argument) => {
				const path = context.fs.resolvePath(context.cwd, argument);
				const info = await context.fs.stat(path).catch(() => undefined);

				if (info === undefined) {
					return { argument, error: "no such file or directory" as const };
				}

				// A directory would have to become an archive to leave the page,
				// and inventing a zip nobody asked for is a worse answer than
				// saying what this does not do.
				if (!info.isFile) {
					return { argument, error: "is a directory — download the files inside it" };
				}

				return { argument, path, bytes: await context.fs.readFileBuffer(path) };
			}),
		);

		let stderr = "";
		let failed = false;

		for (const entry of requested) {
			if ("error" in entry) {
				stderr += `${DOWNLOAD}: ${entry.argument}: ${entry.error}\n`;
				failed = true;
			}
		}

		if (archiveName !== undefined) {
			if (failed) return { stdout: "", stderr, exitCode: 1 };

			const entries = requested.flatMap((entry) =>
				"error" in entry ? [] : { path: archivePath(entry.path), bytes: entry.bytes },
			);
			const name = archiveName.toLowerCase().endsWith(".zip")
				? archiveName
				: `${archiveName}.zip`;

			options.onDownload(name, createZip(entries));
			return { stdout: "", stderr: "", exitCode: 0 };
		}

		for (const entry of requested) {
			if (!("error" in entry)) options.onDownload(entry.path, entry.bytes);
		}

		return { stdout: "", stderr, exitCode: failed ? 1 : 0 };
	},
});

const archivePath = (path: string): string => {
	const homePrefix = `${HOME}/`;
	return path.startsWith(homePrefix) ? path.slice(homePrefix.length) : path.replace(/^\/+/, "");
};
