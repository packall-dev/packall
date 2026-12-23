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
 * The bash commands this terminal registers, as an allow-list. `just-bash` offers about eighty by
 * default, and these are left out:
 *
 * - `gzip`, `gunzip` and `zcat` are built on `node:zlib`, which a browser does not have, so they
 *   would throw.
 * - `html-to-markdown` belongs to a different product, and `bash` and `sh` open a shell inside the
 *   shell, which the session's one queue cannot nest.
 * - `sleep` and `timeout` hold the queue that draws the prompt and feeds a running command, so a
 *   mistyped `sleep 600` would freeze the terminal.
 * - `whoami` and `hostname`, because the prompt answers both.
 *
 * `curl` is absent because it needs a `network` or `fetch` option this shell does not pass.
 */
const BASH_COMMANDS = [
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

	"cat",
	"head",
	"tail",
	"wc",
	"file",
	"diff",
	"od",
	"strings",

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

	"md5sum",
	"sha1sum",
	"sha256sum",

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

/** A mutable copy, as `Bash` requires. */
export const bashCommands = (): Array<CommandName> => [...BASH_COMMANDS];

export const DOWNLOAD = "download";
const ZIP_OPTION = "--zip";

/** `just-bash`'s own refuses to run in a browser. See `tar.ts`. */
const TAR = "tar";

/** Prints the real `--help`, so the terminal can open empty. */
const ABOUT = "about";

export type CommandOptions = {
	/** Session storage stays available to scoped finalizers after Bash aborts the line. */
	readonly fileSystem?: IFileSystem | undefined;
	/** stderr, written as it arrives. */
	readonly write: Writer;
	readonly columns: () => number;
	readonly rows: () => number;
	/** The keyboard, for as long as the command has a question on the screen. */
	readonly input: TerminalInput;
	readonly onArtifacts: (artifacts: ReadonlyArray<Artifact>) => void;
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
 * Commands people type without thinking. Each answer says why the command is not here, which
 * `command not found` does not.
 */
const asides: ReadonlyArray<Command> = [
	...says(
		["sudo", "su", "doas"],
		"user is not in the sudoers file. This incident will be reported.",
		1,
	),

	// `exit` is not in this list because the interpreter handles that builtin before it consults
	// registered commands.
	...says(
		["logout", "quit"],
		"There is nowhere to go: this shell is the page. Close the tab, and the " +
			"filesystem goes with it.",
	),

	// `just-bash` registers `curl` only with a network config.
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

/** Prints one fixed message on stderr. */
function says(names: ReadonlyArray<string>, text: string, exitCode = 0): ReadonlyArray<Command> {
	return names.map((name) => ({
		name,
		execute: () => Promise.resolve({ stdout: "", stderr: `${text}\n`, exitCode }),
	}));
}

/**
 * Points at `--help`, which every command here has. With no argument it prints the real `man`'s own
 * line.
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

/** Trimmed to seven rows, so it does not bury the output above it. */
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

	// An interrupted run leaves a partial tree, and a half-written tarball would look like a
	// bundle.
	if (result.outcome === RunOutcome.Completed && produced.length > 0) {
		options.onArtifacts(await describeArtifacts(produced, [command.name, ...args], context));
	}

	// A registered command's result arrives when it finishes, too late for a progress line, so
	// stderr has already streamed to the screen and only stdout is returned. The exit code is the
	// CLI's own.
	return { stdout, stderr: "", exitCode: result.exitCode };
};

/**
 * Every file a run wrote that still exists, as the artifacts of that run, including the manifest
 * and `IMPORT.md`. Directories and files removed before the end are left out. The arguments start
 * with the program's name, so each artifact records the command as typed.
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
 * `download [--zip <name>] <path>…` saves files from the terminal to the reader's computer. It
 * takes any path, not only a run's artifacts.
 *
 * A browser saves files and not folders, so a directory is accepted only with `--zip`.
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

		// Every file is read before any is handed over, so one wrong path saves nothing. One
		// argument can be several files, so the results are flattened. Errors keep the argument
		// that caused them.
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

					// Without `--zip` there is no archive to put a directory's files in.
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

			// By path, because a command can name a folder and a file inside it.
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
 * `tar -c|-t|-x [-z] [-O] -f <archive> [-C <dir>] [<path>…]`. Paths pick the entries to list or
 * extract, and `-O` prints them instead of writing files.
 *
 * Reading detects gzip from the first two bytes, so `-z` is ignored on `-t` and `-x`. On `-c` it
 * asks for gzip. Flags may be bundled, as in `tar -xzf`.
 *
 * Extraction drops a leading separator and refuses a `..` segment, so an archive cannot write
 * outside its destination.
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
 * A path as an archive stores it: relative to the directory the command ran in, so `cd src && tar
 * -cf ../a.tar one.txt` stores `one.txt`, and without a leading separator when it lies elsewhere.
 *
 * `download --zip` stores paths relative to home instead (see `archivePath`), because buttons run
 * it whatever the terminal's directory is.
 */
const entryName = (cwd: string, path: string): string => {
	const prefix = cwd.endsWith("/") ? cwd : `${cwd}/`;

	return path.startsWith(prefix) ? path.slice(prefix.length) : path.replace(/^[/]+/, "");
};

/**
 * An archive's path, made relative to where it is written. `undefined` for a `..` that would climb
 * out, which is refused rather than clamped.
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
 * Every file under a directory, depth-first and sorted, so the same folder gives the same ZIP each
 * time. Empty directories are left out.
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
