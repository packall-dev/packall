import type {
	Command,
	CommandName,
	ExecResult,
	IFileSystem,
	ResolvedCommandContext,
} from "just-bash/browser";

import { bundleCommand } from "@packall/cli";
import { npmbCommand } from "@packall/npm/command";
import { pypibCommand } from "@packall/pypi/command";
import type { RunnerCommand, TerminalInput, Writer } from "@/lib/browser";
import { HOME, run, RunOutcome } from "@/lib/browser";
import { displayArgv } from "../command";
import type { Artifact } from "./artifacts";
import { DownloadKind } from "./enums/download-kind";
import type { TarEntry } from "./tar";
import { createTar, readTar } from "./tar";
import { countDownload, countRun } from "./usage";
import { createZipInWorker } from "./zip-worker";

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

/** The one command that exists only here, because only a page can do it. */
export const DOWNLOAD = "download";
const ZIP_OPTION = "--zip";

/** `tar`, ours, because `just-bash`'s own refuses to run in a browser. See `tar.ts`. */
const TAR = "tar";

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
const ABOUT = "about";

export type CommandOptions = {
	/** Session storage stays available to scoped finalizers after Bash aborts the line. */
	readonly fileSystem?: IFileSystem | undefined;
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
	/** Reports the expensive preparation step while the page remains usable. */
	readonly onDownloadPending?: ((download: Promise<unknown>) => void) | undefined;
	/** The signal for the run in progress, so Ctrl-C reaches it. */
	readonly signal: () => AbortSignal | undefined;
};

export const shellCommands = (options: CommandOptions): ReadonlyArray<Command> => [
	...[bundleCommand, npmbCommand, pypibCommand].map((command) =>
		packallCommand(command, options),
	),
	{
		name: ABOUT,
		execute: (_args, context) => runPackall(bundleCommand, ["--help"], context, options),
	},
	downloadCommand(options),
	tarCommand(),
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

const packallCommand = (command: RunnerCommand, options: CommandOptions): Command => ({
	name: command.name,
	execute: (args, context) => runPackall(command, args, context, options),
});

const runPackall = async (
	command: RunnerCommand,
	args: ReadonlyArray<string>,
	context: ResolvedCommandContext,
	options: CommandOptions,
): Promise<ExecResult> => {
	let stdout = "";
	const produced: Array<string> = [];

	const result = await run({
		command,
		args,
		fileSystem: options.fileSystem ?? context.fs,
		env: context.exportedEnv,
		stdinAvailable: !context.stdin && !context.fileDescriptors?.has(0),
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

	countRun(command, args, result);

	// Only a finished run is offered for download. A run that was
	// interrupted halfway leaves a partial tree, and a half-written tarball
	// that looks like a bundle is the worst thing this page could hand
	// somebody — it fails at the far end of an air gap, which is the one
	// place nobody can debug it.
	if (result.outcome === RunOutcome.Completed && produced.length > 0) {
		options.onArtifacts(await describeArtifacts(produced, [command.name, ...args], context));
	}

	// `stderr` is empty because it has already been written. A registered
	// command's result arrives when it finishes, which is too late for a
	// progress line, so stderr streams to the screen and only stdout is returned.
	// The exit code is the CLI's own, so `$?` and `||` mean here what they mean
	// anywhere.
	return { stdout, stderr: "", exitCode: result.exitCode };
};

/**
 * Everything a run wrote and left standing, as the artifacts of that run.
 *
 * **Including the two files a bundle carries to describe itself**, which were
 * held out of this list for a while and should not have been. The argument
 * against them was that `--layout dir` and `--layout flat` write them loose
 * beside the tarballs while every other layout seals them inside the archive,
 * so counting them makes the same bundle report a different number of artifacts
 * depending on how it was laid out — which is true, and is a fact about the
 * layouts rather than a reason to hide a file. A panel that showed a directory
 * with one of its three files missing was answering "what did that command
 * make" with less than the command made, and `IMPORT.md` is the file somebody
 * air-gapping a bundle most needs to have brought with them.
 *
 * The list is what still stands as a *file* when the run finished. A path that
 * was written and then removed is not an artifact, and a directory is not one
 * either — both are ordinary in a `--layout dir` run.
 *
 * The arguments start with the program's name, so each artifact records the
 * command as it was typed.
 *
 * Exported for its own test: the rule about what counts is worth pinning
 * without booting a terminal to get at it.
 */
export const describeArtifacts = async (
	paths: ReadonlyArray<string>,
	[program, ...args]: ReadonlyArray<string>,
	context: ResolvedCommandContext,
): Promise<ReadonlyArray<Artifact>> => {
	const command = displayArgv(args, program);
	const at = new Date();

	const stats = await Promise.all(
		paths.map(async (path) => ({
			path,
			info: await context.fs.stat(path).catch(() => undefined),
		})),
	);

	return stats.flatMap(({ path, info }) =>
		info?.isFile === true
			? // `identity` is what the panel follows a rename by. Read here
				// rather than later because here is the one moment the file is
				// certainly the one this run wrote.
				{ path, identity: info.identity, bytes: info.size, command, at }
			: [],
	);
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
 *
 * **`--zip` is what makes a directory a legal argument**, and the asymmetry is
 * the point rather than an omission. A browser saves files, not folders, so a
 * folder has to become an archive on the way out; with `--zip` the archive and
 * its name are both already asked for, and putting the folder in it invents
 * nothing. Without one there is no archive to put anything in, so
 * `download bundles/` still says so instead of guessing at a name.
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
		//
		// One argument can be several files — that is what naming a directory
		// under `--zip` means — so the results are flattened rather than paired
		// with the arguments one to one. Errors keep the argument that caused
		// them, because that is the word somebody typed.
		const requested = (
			await Promise.all(
				paths.map(async (argument) => {
					const path = context.fs.resolvePath(context.cwd, argument);
					const info = await context.fs.stat(path).catch(() => undefined);

					if (info === undefined) {
						return [{ argument, error: "no such file or directory" }];
					}

					if (info.isFile) {
						return [{ argument, path, bytes: await context.fs.readFileBuffer(path) }];
					}

					// A directory has to become an archive to leave the page.
					// Under `--zip` there is already an archive being made and a
					// name for it, so the folder is the obvious thing to put in
					// it; without one there is nothing to put the files in, and
					// inventing a zip nobody asked for is a worse answer than
					// saying what this does not do.
					if (archiveName === undefined) {
						return [
							{
								argument,
								error: `is a directory — name an archive with \`${ZIP_OPTION}\`, or download the files inside it`,
							},
						];
					}

					const inside = await filesUnder(context.fs, path);
					if (inside.length === 0) return [{ argument, error: "is an empty directory" }];

					return Promise.all(
						inside.map(async (file) => ({
							argument,
							path: file,
							bytes: await context.fs.readFileBuffer(file),
						})),
					);
				}),
			)
		).flat();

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

			// By path, because naming a folder and a file inside it is a
			// reasonable thing to type and two entries for one file is not a
			// reasonable thing to put in a ZIP.
			const seen = new Set<string>();
			const entries = requested.flatMap((entry) => {
				if ("error" in entry || seen.has(entry.path)) return [];
				seen.add(entry.path);

				return { path: archivePath(entry.path), bytes: entry.bytes };
			});
			const name = archiveName.toLowerCase().endsWith(".zip")
				? archiveName
				: `${archiveName}.zip`;

			const download = createZipInWorker(entries, options.signal());
			options.onDownloadPending?.(download);
			options.onDownload(name, await download);
			countDownload(DownloadKind.Zip);
			return { stdout: "", stderr: "", exitCode: 0 };
		}

		const found = requested.flatMap((entry) => ("error" in entry ? [] : [entry]));
		for (const entry of found) options.onDownload(entry.path, entry.bytes);
		if (found.length > 0) countDownload(DownloadKind.File);

		return { stdout: "", stderr, exitCode: failed ? 1 : 0 };
	},
});

/**
 * `tar -c|-t|-x [-z] [-O] -f <archive> [-C <dir>] [<path>…]` — the bundle
 * format, opened where it was written. Paths pick the entries to list or
 * extract, and `-O` prints them instead of writing files.
 *
 * **Gzip is detected rather than declared** when reading. `-z` is accepted and
 * ignored on `-t` and `-x`, because the first two bytes of the file answer the
 * question the flag was invented to ask, and GNU tar stopped requiring it long
 * enough ago that nobody types it any more. On `-c` it is a request, since
 * there is nothing to look at yet.
 *
 * **Bundled flags**, because `tar -xzf` is how the command is typed and
 * `tar -x -z -f` is how nobody types it.
 *
 * A leading separator is dropped on extraction and a `..` segment is refused
 * rather than resolved, so an archive cannot write outside the directory it was
 * pointed at. There is no host here to protect — the filesystem is a `Map` in
 * this tab — but a file that lands somewhere other than where the command said
 * it would is a surprise wherever it happens.
 */
const tarCommand = (): Command => ({
	name: TAR,
	execute: async (args, context) => {
		const { flags, archive, into, named } = tarArguments(args);

		const modes = ["c", "t", "x"].filter((mode) => flags.has(mode));
		if (modes.length !== 1 || archive === undefined) return tarUsage();

		const [mode] = modes;
		const target = context.fs.resolvePath(context.cwd, archive);
		const destination = context.fs.resolvePath(context.cwd, into ?? ".");

		if (mode === "c") {
			if (named.length === 0) return tarUsage();

			const gathered = await Promise.all(
				named.map(async (argument) => {
					const path = context.fs.resolvePath(context.cwd, argument);
					const info = await context.fs.stat(path).catch(() => undefined);

					if (info === undefined) return { problem: `${argument}: no such file` };

					return { paths: info.isFile ? [path] : await filesUnder(context.fs, path) };
				}),
			);

			const problems = gathered
				.map((entry) => ("problem" in entry ? `${TAR}: ${entry.problem}\n` : ""))
				.join("");
			if (problems.length > 0) return { stdout: "", stderr: problems, exitCode: 1 };

			const paths = [...new Set(gathered.flatMap((entry) => entry.paths ?? []))].filter(
				(path) => path !== target,
			);
			const packed = await Promise.all(
				paths.map(async (path) => ({
					bytes: await context.fs.readFileBuffer(path),
					path: entryName(context.cwd, path),
				})),
			);

			await context.fs.writeFile(target, await createTar(packed, flags.has("z")));

			return { stdout: "", stderr: "", exitCode: 0 };
		}

		const info = await context.fs.stat(target).catch(() => undefined);
		if (info === undefined || !info.isFile) {
			return { stdout: "", stderr: `${TAR}: ${archive}: cannot open\n`, exitCode: 2 };
		}

		const found = await readTar(await context.fs.readFileBuffer(target)).catch(
			(cause: unknown) => (cause instanceof Error ? cause : new Error(String(cause))),
		);

		if (found instanceof Error) {
			return {
				stdout: "",
				stderr: `${TAR}: ${archive}: does not look like a tar archive\n`,
				exitCode: 2,
			};
		}

		const { entries, missing } = selectEntries(found, named);
		if (missing.length > 0) {
			return {
				stdout: "",
				stderr: missing.map((path) => `${TAR}: ${path}: not found in archive\n`).join(""),
				exitCode: 2,
			};
		}

		if (mode === "t") {
			return {
				stdout: entries.map((entry) => `${entry.path}\n`).join(""),
				stderr: "",
				exitCode: 0,
			};
		}

		if (flags.has("O")) {
			return {
				stdout: entries.map((entry) => byteString(entry.bytes)).join(""),
				stdoutKind: "bytes",
				stderr: "",
				exitCode: 0,
			};
		}

		const planned: ReadonlyArray<Unpacking> = entries.map((entry) => {
			const inside = containedPath(entry.path);

			return inside === undefined
				? { problem: `refusing to write outside ${into ?? "."}: ${entry.path}` }
				: { entry, target: `${destination}/${inside}` };
		});

		await Promise.all(
			planned.map((step) => {
				if (!("entry" in step)) return undefined;

				return step.entry.isDirectory
					? context.fs.mkdir(step.target, { recursive: true })
					: context.fs.writeFile(step.target, step.entry.bytes);
			}),
		);

		const stderr = planned
			.map((step) => ("problem" in step ? `${TAR}: ${step.problem}\n` : ""))
			.join("");

		return { stdout: "", stderr, exitCode: stderr.length > 0 ? 1 : 0 };
	},
});

const isPickedBy = (entry: TarEntry, path: string) => {
	const picked = path.replace(/\/+$/, "");
	return entry.path === picked || entry.path.startsWith(`${picked}/`);
};

/** A directory picks everything under it. With no path, every entry is picked. */
const selectEntries = (entries: ReadonlyArray<TarEntry>, named: ReadonlyArray<string>) => {
	if (named.length === 0) return { entries, missing: [] };

	return {
		entries: entries.filter((entry) => named.some((path) => isPickedBy(entry, path))),
		missing: named.filter((path) => !entries.some((entry) => isPickedBy(entry, path))),
	};
};

/** `stdoutKind: "bytes"` takes one character for each byte. */
const byteString = (bytes: Uint8Array): string => {
	// One call cannot take a whole file as arguments, and a string for each byte
	// freezes the tab on a large one.
	const chunkSize = 8192;
	let text = "";
	for (let at = 0; at < bytes.length; at += chunkSize)
		text += String.fromCharCode(...bytes.subarray(at, at + chunkSize));

	return text;
};

/** One entry of a tarball, decided: written, made, or reported and skipped. */
type Unpacking =
	| { readonly entry: TarEntry; readonly target: string }
	| { readonly problem: string };

const tarUsage = (): ExecResult => ({
	stdout: "",
	stderr: `usage: ${TAR} -c|-t|-x [-z] [-O] -f <archive> [-C <dir>] [<path>...]\n`,
	exitCode: 2,
});

/**
 * `-xzf` is one argument and three flags. `f` and `C` take the next argument
 * when they come last. That argument is a value even if it starts with `-`, and
 * the same text later is a path.
 */
const tarArguments = (args: ReadonlyArray<string>) => {
	const flags = new Set<string>();
	const values = new Map<string, string>();
	const named: string[] = [];
	let expecting: string | undefined;

	for (const argument of args) {
		if (expecting !== undefined) {
			values.set(expecting, argument);
			expecting = undefined;
		} else if (argument.startsWith("-")) {
			for (const flag of argument.slice(1)) flags.add(flag);
			const last = argument.at(-1);
			if (last === "f" || last === "C") expecting = last;
		} else named.push(argument);
	}

	return { flags, archive: values.get("f"), into: values.get("C"), named };
};

/**
 * A path as it will be stored, which is as it was named.
 *
 * Relative to the directory the command ran in, so `cd src && tar -cf ../a.tar
 * one.txt` stores `one.txt`, and stripped of its leading separator when it is
 * somewhere else entirely — an archive path is relative by definition, and an
 * absolute one is how an archive escapes the directory it is unpacked into.
 *
 * Not the rule `download --zip` uses — see `archivePath`, which is relative to
 * home — and the two differ for a reason: `download` is driven by buttons in a
 * panel that has no idea where the terminal happens to be, and an archive whose
 * shape depended on that would be a button doing different things on different
 * days.
 */
const entryName = (cwd: string, path: string): string => {
	const prefix = cwd.endsWith("/") ? cwd : `${cwd}/`;

	return path.startsWith(prefix) ? path.slice(prefix.length) : path.replace(/^[/]+/, "");
};

/**
 * A path out of an archive, made relative to wherever it is being written.
 *
 * `undefined` when it cannot be — a `..` that would climb out, which is refused
 * rather than clamped, because an archive asking to write above its destination
 * is not one whose intent is worth guessing at.
 */
const containedPath = (path: string): string | undefined => {
	const segments = path
		.replace(/^[/]+/, "")
		.split("/")
		.filter((segment) => segment !== "." && segment !== "");

	if (segments.includes("..")) return undefined;

	return segments.join("/");
};

const archivePath = (path: string): string => {
	const homePrefix = `${HOME}/`;
	return path.startsWith(homePrefix) ? path.slice(homePrefix.length) : path.replace(/^\/+/, "");
};

/**
 * Every file under a directory, in the order the tree walks them.
 *
 * Depth-first and sorted, so the same folder produces the same ZIP twice
 * running — a diffable archive is worth the `sort`, and the directory listing
 * of a `Map`-backed filesystem is in whatever order things were written.
 *
 * Empty directories are not carried across. A ZIP can hold one, and a bundle
 * layout that produced one would be a bug rather than something to preserve.
 *
 * Exported for its own test: "what does naming a folder actually download" is
 * the question this command's new half exists to answer.
 */
const filesUnder = async (
	fs: ResolvedCommandContext["fs"],
	directory: string,
): Promise<ReadonlyArray<string>> => {
	const names = await fs.readdir(directory).catch(() => []);
	// The root is the one directory whose path already ends in its separator.
	const base = directory === "/" ? "" : directory;

	const found = await Promise.all(
		names.toSorted().map(async (name) => {
			const path = `${base}/${name}`;
			const info = await fs.stat(path).catch(() => undefined);

			if (info === undefined) return [];
			if (info.isFile) return [path];

			return info.isDirectory ? filesUnder(fs, path) : [];
		}),
	);

	return found.flat();
};
