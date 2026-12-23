import type { Bash, Command, IFileSystem } from "just-bash/browser";

import { bundleCommandInput } from "@packall/cli";
import { deploymentConfig, shortRevision } from "@/configs/deployment.config";
import type { InputSink, TerminalInput, Writer } from "@/lib/browser";
import { CAPACITY_BYTES, HOME, shortenHome } from "@/lib/browser";
// This site's own manifest, so the first command has something to resolve.
import sitePackageJson from "../../../../package.json?raw";
import type { Artifact, ArtifactStore } from "./artifacts";
import { bashCommands, shellCommands } from "./commands";
import { decodeKeys } from "./keys";
import type { Editor } from "./line";
import {
	applyKey,
	CLEAR_LINE,
	emptyEditor,
	INTERRUPT,
	PROMPT,
	remember,
	render,
	splitKeys,
} from "./line";

/** A file the user attached, with the absolute virtual path used on the command line. */
export type AttachedFile = {
	readonly path: string;
	readonly content: string;
};

/** A full reset. `\u001b[2J` wipes the visible screen and leaves the scrollback. */
const RESET = "\u001bc";

/**
 * Must not be `package.json`. A link can name that file, and the shell would
 * bundle this sample instead of reporting that the file is missing.
 */
const SAMPLE_MANIFEST = "package.web.json";

const green = (text: string): string => `\u001b[1;32m${text}\u001b[0m`;

const channelLabels = { next: "Next", preview: "Preview" } as const;

/** `version: 0.6.0`, and on a preview `version: 0.6.0 · Next · 1a2b3c4`. */
export const versionLine = (
	version: string,
	channel: keyof typeof channelLabels | undefined,
	revision: string,
): string => {
	if (channel === undefined) return `version: ${version}`;
	const short = shortRevision(revision);
	return [`version: ${version}`, channelLabels[channel], ...(short ? [short] : [])].join(" · ");
};

/** The version is the CLI's own constant. A preview appends its channel and revision. */
const BANNER: ReadonlyArray<string> = [
	green("                    _         _ _"),
	green(" _ __   __ _  ___  | | ____ _| | |"),
	green("| '_ \\ / _` |/ __| | |/ / _` | | |"),
	green("| |_) | (_| | (__  |   < (_| | | |"),
	green("| .__/ \\__,_|\\___| |_|\\_\\__,_|_|_|"),
	green("|_|"),
	"",
	"Bundle npm and PyPI packages and their whole dependency closure into",
	"archives you can carry across an air gap. The Packall CLI runs in your",
	"browser: no server, and no file you attach ever leaves this tab.",
	"",
	versionLine(
		bundleCommandInput.toolVersion,
		deploymentConfig.previewChannel,
		deploymentConfig.revision,
	),
	"",
	"Commands: packall, npmb, pypib, about, download <path>, tar — and a",
	"          real bash: ls, cat, echo, mkdir, pipes and redirects all work.",
	`Sample: ${SAMPLE_MANIFEST}, the package.json this site is built from.`,
	`Try: packall -f ${SAMPLE_MANIFEST} --dry-run · ls · cat ${SAMPLE_MANIFEST}`,
	"     pypib requests==2.32.3 --dry-run",
];

export type SessionOptions = {
	readonly write: Writer;
	/**
	 * Read for each run, because the terminal is measured after the session is made and again on
	 * resize.
	 */
	readonly columns: () => number;
	/** Read for each run. A prompt spans several rows. */
	readonly rows: () => number;
	readonly artifacts: ArtifactStore;
	readonly onDownload: (path: string, bytes: Uint8Array) => void;
	readonly onDownloadPending?:
		| ((download: Promise<unknown>, abort: () => void) => void)
		| undefined;
};

export type Session = {
	/** Fills the filesystem, says what the terminal is, then hands over the prompt. */
	readonly boot: () => void;
	/** As `wterm` delivered them. */
	readonly feed: (data: string) => void;
	/** Runs a command line the page composed, as if typed. */
	readonly submit: (line: string) => void;
	/** Writes the file at the path the form picked, independent of the current directory. */
	readonly attach: (file: AttachedFile) => void;
	readonly dispose: () => void;
};

/**
 * One unit of work. Keys and commands share a queue because their order matters: a line typed while
 * a command runs belongs after it.
 */
type Input =
	| { readonly _tag: "Attach"; readonly file: AttachedFile }
	| { readonly _tag: "Key"; readonly key: string }
	| { readonly _tag: "Line"; readonly line: string; readonly isEchoed: boolean };

export const createSession = (options: SessionOptions): Session => {
	const { write, columns, rows, artifacts, onDownload, onDownloadPending } = options;

	/** The working directory. Held here because `Bash` does not keep it between commands. */
	let cwd = HOME;

	let editor: Editor = { ...emptyEditor, prompt: promptFor(HOME) };
	let queue: Array<Input> = [];
	const attached = new WeakSet<AttachedFile>();
	let isPumping = false;
	let running: AbortController | undefined = undefined;
	let isDisposed = false;
	let bash: Bash | undefined = undefined;

	/**
	 * Whether a prompt is on screen with the editor's line under it. A shell prints its prompt when
	 * it has nothing left to do, not after each command.
	 */
	let isPrompting = false;

	/**
	 * The prompt holding the keyboard, if one is. While a command's question is on screen, the keys
	 * go to it and not to the line editor.
	 */
	let foreground: InputSink | undefined = undefined;

	const say = (text: string) => {
		if (!isDisposed) write(toTerminalNewlines(text));
	};

	const keyboard: TerminalInput = {
		acquire: (sink) => {
			foreground = sink;

			return () => {
				// A late release must not take the keyboard from the prompt that has it now.
				if (foreground === sink) foreground = undefined;
			};
		},
	};

	const commands = (fileSystem: IFileSystem) =>
		shellCommands({
			fileSystem,
			write: say,
			columns,
			rows,
			input: keyboard,
			onArtifacts: (produced: ReadonlyArray<Artifact>) => artifacts.add(produced),
			onDownload,
			onDownloadPending:
				onDownloadPending === undefined
					? undefined
					: (download) => onDownloadPending(download, () => running?.abort()),
			signal: () => running?.signal,
		});

	const runLine = async (line: string, isEchoed: boolean): Promise<void> => {
		if (!isEchoed) {
			// Pressing Run while a line is half-typed wipes it from the screen. The editor keeps
			// it, and the drain redraws it once the command is done.
			if (isPrompting) say(CLEAR_LINE);
			isPrompting = false;

			say(`${editor.prompt}${line}\r\n`);
			editor = { ...editor, history: remember(editor.history, line) };
		}

		if (bash === undefined) return;

		const controller = new AbortController();
		running = controller;

		try {
			const result = await bash.exec(line, {
				cwd,
				// A line that stops early, on a syntax error or `exit`, returns the instance's
				// original environment. Without `PWD` here, that would move the shell home.
				env: { PWD: cwd },
				signal: controller.signal,
			});

			// `exec` runs against a copy of the shell's state and never writes it back, so
			// `getCwd()` always answers with the starting directory. The new directory comes back
			// as `PWD` in the result's environment.
			cwd = result.env.PWD ?? cwd;

			if (result.stdout.length > 0) say(endLine(result.stdout));
			if (result.stderr.length > 0) say(red(endLine(result.stderr)));
		} catch (cause) {
			// A throw here is the interpreter failing rather than a command exiting non-zero.
			say(red(`${describe(cause)}\n`));
		} finally {
			running = undefined;
			editor = { ...editor, prompt: promptFor(cwd) };
			await reconcileArtifacts(bash.fs, artifacts);
		}
	};

	const handleKey = (key: string) => {
		const result = applyKey(editor, key);
		editor = result.editor;
		say(result.output);

		if (result._tag !== "Submit") return;

		isPrompting = false;
		if (result.line.length > 0) {
			queue.unshift({ _tag: "Line", line: result.line, isEchoed: true });
		}
	};

	/**
	 * Takes one input, then goes back for the next. Keys are handled synchronously, while commands
	 * and file writes yield, so `isPumping` is false again by the time `feed` returns. Clearing it
	 * on a promise would leave the second of two keystrokes in one tick waiting for a third.
	 */
	const drain = () => {
		if (isDisposed || bash === undefined) {
			isPumping = false;
			return;
		}

		const input = queue.shift();
		if (input === undefined) {
			if (!isPrompting) {
				say(render(editor));
				isPrompting = true;
			}

			isPumping = false;
			return;
		}

		if (input._tag === "Key") {
			handleKey(input.key);
			drain();
			return;
		}

		if (input._tag === "Attach") {
			const { path, content } = input.file;
			void bash
				.writeFile(path, content)
				.then(() => artifacts.remove(path))
				.catch((cause) => say(red(`${describe(cause)}\n`)))
				.then(drain);
			return;
		}
		void runLine(input.line, input.isEchoed).then(drain);
	};

	const pump = () => {
		if (isPumping) return;

		isPumping = true;
		drain();
	};

	return {
		boot: () => {
			if (isDisposed) return;

			say(RESET);
			for (const line of BANNER) say(`${line}\r\n`);
			say(`\r\n`);

			void (async () => {
				const { Bash } = await import("just-bash/browser");

				if (isDisposed) return;

				bash = new Bash({
					cwd: HOME,
					// This site's own manifest, so `packall -f package.web.json --dry-run` works
					// without finding a file first.
					files: { [`${HOME}/${SAMPLE_MANIFEST}`]: sitePackageJson },
					env: { HOME, TERM: "xterm-256color" },
					// See `CAPACITY_BYTES`.
					executionLimits: { maxFileSystemBytes: CAPACITY_BYTES },
					commands: bashCommands(),
				});

				for (const command of commands(bash.fs)) bash.registerCommand(command);
				bash.registerCommand(historyCommand(() => editor.history));

				pump();
			})();
		},

		feed: (data) => {
			if (isDisposed) return;

			// In raw mode a prompt receives Ctrl-C as a key. Closing its input
			// interrupts the run just as aborting the command does between prompts.
			const sink = foreground;
			if (sink !== undefined) {
				for (const key of decodeKeys(data)) sink.key(key);
				return;
			}

			for (const key of splitKeys(data)) {
				const current = running;

				// Ctrl-C abandons the running command, so it does not wait in the queue behind it.
				if (current !== undefined && key === INTERRUPT) {
					say("^C\r\n");
					current.abort();
					continue;
				}

				queue.push({ _tag: "Key", key });
			}

			pump();
		},

		submit: (line) => {
			if (isDisposed) return;

			queue.push({ _tag: "Line", line, isEchoed: false });
			pump();
		},

		attach: (file) => {
			// The form sends all attachments on each change. Replaying an old
			// attachment would undo edits made in the shell.
			if (isDisposed || attached.has(file)) return;
			attached.add(file);
			queue.push({ _tag: "Attach", file });
			pump();
		},

		dispose: () => {
			isDisposed = true;
			queue = [];
			foreground = undefined;
			running?.abort();
			running = undefined;
		},
	};
};

/** `just-bash`'s own never sees the lines typed here. */
const historyCommand = (lines: () => ReadonlyArray<string>): Command => ({
	name: "history",
	execute: (args) =>
		Promise.resolve(
			args.length > 0
				? { stdout: "", stderr: "usage: history\n", exitCode: 2 }
				: {
						stdout: lines()
							.map((line, at) => `${String(at + 1).padStart(5)}  ${line}\n`)
							.join(""),
						stderr: "",
						exitCode: 0,
					},
		),
});

/**
 * Puts the artifact list back in agreement with the filesystem. Run after every command, because
 * `rm bundle.tgz` or `mv bundle.tgz offline.tgz` can be typed.
 *
 * A path that is no longer a file is looked up by its identity, in case it moved.
 */
export const reconcileArtifacts = async (
	fs: IFileSystem,
	artifacts: ArtifactStore,
): Promise<void> => {
	const current = artifacts.list();
	if (current.length === 0) return;

	const checked = await Promise.all(
		current.map(async ({ path }) => ({
			path,
			exists: await fs.exists(path).catch(() => false),
		})),
	);

	const present = new Set(checked.flatMap((entry) => (entry.exists ? entry.path : [])));

	const missing = current.filter((artifact) => !present.has(artifact.path));
	if (missing.length > 0) {
		const relocated = await locate(fs, new Set(missing.flatMap((a) => a.identity ?? [])));

		for (const artifact of missing) {
			const found =
				artifact.identity === undefined ? undefined : relocated.get(artifact.identity);
			if (found === undefined) continue;

			artifacts.move(artifact.path, found);
			present.add(found);
		}
	}

	artifacts.retain(present);
};

/**
 * `stat` follows symlinks, so without a limit `ln -s . loop` would send this walk into itself
 * forever. `--layout dir` is two levels under `--out`.
 */
const WALK_DEPTH = 32;

/**
 * Where each of these files is now, by the filesystem's identity for it. The filesystem cannot say
 * where a file went, so this walks it. It starts at the root because `--out /tmp/bundles` is
 * outside home.
 */
const locate = async (
	fs: IFileSystem,
	wanted: ReadonlySet<string>,
): Promise<ReadonlyMap<string, string>> => {
	if (wanted.size === 0) return new Map();

	const files = await walk(fs, "/", 0);

	return new Map(
		files.flatMap(({ identity, path }) => (wanted.has(identity) ? [[identity, path]] : [])),
	);
};

type Located = { readonly identity: string; readonly path: string };

const walk = async (
	fs: IFileSystem,
	directory: string,
	depth: number,
): Promise<ReadonlyArray<Located>> => {
	if (depth > WALK_DEPTH) return [];

	const names = await fs.readdir(directory).catch(() => []);
	// The root is the one directory whose path already ends in its separator.
	const base = directory === "/" ? "" : directory;

	const found = await Promise.all(
		names.map(async (name) => {
			const path = `${base}/${name}`;
			const info = await fs.stat(path).catch(() => undefined);

			if (info === undefined) return [];
			if (info.isDirectory) return walk(fs, path, depth + 1);

			return info.identity === undefined ? [] : [{ identity: info.identity, path }];
		}),
	);

	return found.flat();
};

/**
 * A bare `
 * ` moves the cursor down a row and leaves the column, so output would stair-step across the
 * screen. The CLI and `just-bash` leave that to a TTY driver. Existing `\r
 * ` pairs are kept.
 */
const toTerminalNewlines = (text: string): string => text.replace(/\r?\n/g, "\r\n");

/** Output that does not end in a newline would otherwise run into the prompt. */
const endLine = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);

/**
 * `guest`, because there is no machine to name, and `~` for home. The colours separate what was
 * typed from what came back. The green is the page's own accent, through the palette `.wterm` sets
 * in `app.css`.
 */
const promptFor = (cwd: string): string =>
	`${green("user@guest")}:${dim(shortenHome(cwd))}${PROMPT}`;

const dim = (text: string): string => `\u001b[2m${text}\u001b[0m`;

const red = (text: string): string => `\u001b[31m${text}\u001b[0m`;

const describe = (cause: unknown): string =>
	cause instanceof Error ? cause.message : String(cause);
