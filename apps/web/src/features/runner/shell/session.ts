/**
 * The shell around the command.
 *
 * A terminal that only replays a run somebody pressed a button for is a video.
 * This is a shell: `just-bash` supplies a real bash — parser, expansions,
 * pipelines, redirects, and a virtual filesystem — and `packall` is registered
 * into it as an ordinary command. So the page does not have to answer "what
 * happens if I type `packall --json > out.json`" with a special case; it
 * answers it the way bash does.
 *
 * **Why not `@wterm/just-bash`'s `BashShell`.** It is the obvious component
 * for this and it cannot be used, for one specific reason: to keep track of
 * the working directory it runs every line *twice* — once for its output, then
 * again with output discarded so it can read `pwd` afterwards. For `ls` that
 * is invisible. For `packall` it would resolve the registry twice, download
 * twice, and write every artifact twice.
 *
 * It re-execs because it has to: `Bash.exec` runs against a copy of its own
 * state and never writes back, so `cd` is invisible to the next call and
 * `getCwd()` answers with where the shell started. This session keeps the
 * directory itself and reads the new one out of the result's `PWD` — one
 * variable rather than a second run of the command. See `runLine`.
 *
 * The other reason is streaming. `exec` returns its output when it finishes,
 * which is exactly wrong for a progress line, so the `packall` command writes
 * stderr straight to the screen and returns only stdout. See `commands.ts`.
 */

import type { Bash, IFileSystem } from "just-bash/browser";

import { VERSION } from "@packall/cli";
import type { InputSink, TerminalInput, Writer } from "@/lib/browser";
import { CAPACITY_BYTES, HOME, shortenHome } from "@/lib/browser";
// This site's own manifest, preloaded so the first interesting command anybody
// could type has something real to resolve. See `boot`.
import sitePackageJson from "../../../../package.json?raw";
import type { Artifact, ArtifactStore } from "./artifacts";
import { bashCommands, shellCommands } from "./commands";
import { decodeKeys } from "./keys";
import type { Editor } from "./line";
import { applyKey, CLEAR_LINE, emptyEditor, INTERRUPT, PROMPT, render, splitKeys } from "./line";

/** A file the user attached, by the name it will be referred to on the command line. */
export type AttachedFile = {
	readonly name: string;
	readonly content: string;
};

/**
 * A full reset, not a screen clear.
 *
 * `\u001b[2J` wipes the visible screen and leaves the scrollback intact, so
 * everything anybody has run stays one scroll away and the terminal quietly
 * accumulates it. `RIS` starts over, which is what clearing means — while the
 * scrollback *within* a session stays scrollable, which is the point of having
 * a real terminal.
 */
const RESET = "\u001bc";

/** The tool's green, for the one place a page should look like a terminal. */
const green = (text: string): string => `\u001b[1;32m${text}\u001b[0m`;

/**
 * The greeting, and the first thing anybody reads.
 *
 * Three lines of prose is what a README opens with, and nobody reads a
 * README they did not ask for. A banner is read, because it is what a shell
 * prints when you sit down at one — so the same facts arrive as an
 * invitation instead of a disclaimer.
 *
 * The version is the CLI's own constant rather than a number typed here,
 * which is also why booting no longer runs `--version`: that printed the
 * same number a second time, three lines further down.
 */
const BANNER: ReadonlyArray<string> = [
	green("                    _         _ _"),
	green(" _ __   __ _  ___  | | ____ _| | |"),
	green("| '_ \\ / _` |/ __| | |/ / _` | | |"),
	green("| |_) | (_| | (__  |   < (_| | | |"),
	green("| .__/ \\__,_|\\___| |_|\\_\\__,_|_|_|"),
	green("|_|"),
	"",
	"Bundle npm packages and their whole dependency closure into tarballs you",
	"can carry across an air gap. This is the published CLI, running in your",
	"tab: no server, and no file you attach ever leaves it.",
	"",
	`version: ${VERSION}`,
	"",
	"Commands: packall (or npmb), about, download <path>, tar — and a real",
	"          bash: ls, cat, echo, mkdir, pipes and redirects all work.",
	"Try: packall -f package.json --dry-run · ls · cat package.json | head -20",
];

export type SessionOptions = {
	readonly write: Writer;
	/** Read per run: the terminal is measured after the session is made, and on resize. */
	readonly columns: () => number;
	/** Likewise. A prompt is drawn over several rows, so it asks how many there are. */
	readonly rows: () => number;
	readonly artifacts: ArtifactStore;
	/** Hands a file to the browser's download machinery. */
	readonly onDownload: (path: string, bytes: Uint8Array) => void;
	readonly onDownloadPending?:
		| ((download: Promise<unknown>, abort: () => void) => void)
		| undefined;
};

export type Session = {
	/** Fills the filesystem, says what the terminal is, then hands over the prompt. */
	readonly boot: () => void;
	/** Keystrokes, exactly as `wterm` delivered them. */
	readonly feed: (data: string) => void;
	/** Runs a command line the page composed, as though it had been typed. */
	readonly submit: (line: string) => void;
	/**
	 * Puts a file in the shell, replacing any of the same name.
	 *
	 * Attachments land at the root of the home directory rather than in a
	 * folder of their own, because the command somebody copies out of here has
	 * to be the command they would run at home — and at home the file is just
	 * sitting there.
	 */
	readonly attach: (file: AttachedFile) => void;
	readonly dispose: () => void;
};

/**
 * One unit of work.
 *
 * Keys and commands share a queue because their order matters to each other:
 * a line typed while a command runs belongs *after* it, and the command a line
 * submitted belongs before whatever was typed next.
 */
type Input =
	| { readonly _tag: "Key"; readonly key: string }
	| { readonly _tag: "Line"; readonly line: string; readonly isEchoed: boolean };

export const createSession = (options: SessionOptions): Session => {
	const { write, columns, rows, artifacts, onDownload, onDownloadPending } = options;

	/**
	 * Where the shell is, which only the shell knows.
	 *
	 * Held here rather than asked of `Bash`, because `Bash` does not keep it —
	 * see the note in `runLine`, which is the whole reason `cd` used to do
	 * nothing at all.
	 */
	let cwd = HOME;

	let editor: Editor = { ...emptyEditor, prompt: promptFor(HOME) };
	let queue: Array<Input> = [];
	let isPumping = false;
	let running: AbortController | undefined = undefined;
	let isDisposed = false;
	let bash: Bash | undefined = undefined;

	/**
	 * Whether a prompt is on screen with the editor's line under it.
	 *
	 * A shell prints its prompt when it has nothing left to do, not at the end
	 * of each thing it did — which is the difference between the prompt
	 * appearing once and appearing in front of a command that was already
	 * queued behind it.
	 */
	let isPrompting = false;

	/**
	 * The prompt holding the keyboard, if one is.
	 *
	 * A question the command asked is a foreground process, exactly as it is in
	 * a shell: while it is on screen the keys are its, and the line editor —
	 * which is what has them the rest of the time — sees none of them. That is
	 * the whole of what stood between this terminal and Effect's prompts, and it
	 * is routing rather than capability.
	 */
	let foreground: InputSink | undefined = undefined;

	const say = (text: string) => {
		if (!isDisposed) write(toTerminalNewlines(text));
	};

	const keyboard: TerminalInput = {
		acquire: (sink) => {
			foreground = sink;

			return () => {
				// Only if it is still ours. Prompts are asked one at a time here,
				// but a late release must not take the keyboard from whoever has
				// it now — the failure would be a terminal that stops answering.
				if (foreground === sink) foreground = undefined;
			};
		},
	};

	const commands = shellCommands({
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
			// Pressing Run while something was half-typed leaves a prompt and a
			// line in the way. It is wiped rather than scrolled past, and the
			// editor keeps it — the drain redraws it once the command is done.
			if (isPrompting) say(CLEAR_LINE);
			isPrompting = false;

			say(`${editor.prompt}${line}\r\n`);
		}

		if (bash === undefined) return;

		const controller = new AbortController();
		running = controller;

		try {
			const result = await bash.exec(line, {
				cwd,
				// `PWD` is passed as well as `cwd`, and it is not redundant. A
				// line that *bails* — a syntax error, `exit` — returns the
				// instance's original environment rather than the one it ran
				// with, so reading `PWD` back would silently teleport the shell
				// home on every typo. Setting it here means the fallback carries
				// the directory we handed in.
				env: { PWD: cwd },
				signal: controller.signal,
			});

			// **`cd` only sticks because of this line.** `exec` runs against a
			// *copy* of the shell's state — `{ ...this.state, cwd }` — and never
			// writes it back, so `getCwd()` answers with the directory the shell
			// started in no matter what ran. Asking it, which is what this did
			// before, meant `cd bundles` printed nothing, changed nothing, and
			// left `pwd` reporting `/home/user`.
			//
			// The new directory does come back, in the result's environment,
			// because `PWD` is an ordinary variable. So the session keeps the
			// working directory and hands it to the next command, which is what
			// a shell is: the thing that remembers where you are.
			//
			// This is also the real reason `@wterm/just-bash`'s `BashShell` runs
			// every line twice — it re-execs to read `pwd` back. One `PWD` is
			// cheaper than a second run of the command.
			cwd = result.env.PWD ?? cwd;

			if (result.stdout.length > 0) say(endLine(result.stdout));
			if (result.stderr.length > 0) say(red(endLine(result.stderr)));
		} catch (cause) {
			// A throw here is the interpreter itself failing rather than a
			// command exiting non-zero, so it is reported as what it is.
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

		// Whatever happens next, the line that was under the prompt is gone.
		isPrompting = false;
		if (result.line.length > 0) {
			// In front of anything typed since, which is where a shell runs it.
			queue.unshift({ _tag: "Line", line: result.line, isEchoed: true });
		}
	};

	/**
	 * Takes one input, then goes back for the next.
	 *
	 * Keys are handled and recursed into synchronously; only a command yields.
	 * That is not an optimisation — it is what makes `isPumping` false again by
	 * the time `feed` returns, so two keystrokes arriving in the same tick both
	 * get looked at. Clearing the flag in a `finally` on a promise instead
	 * leaves the second one sitting in the queue until a third arrives, which
	 * is a delay of one keystroke and looks exactly like a dropped key.
	 */
	const drain = () => {
		if (isDisposed) {
			isPumping = false;
			return;
		}

		const input = queue.shift();
		if (input === undefined) {
			// Nothing left to do, which is when a shell asks for more.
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
					// One real manifest, sitting where a manifest sits, so the
					// first interesting command anybody could type — `packall -f
					// package.json --dry-run` — has something to resolve without
					// them having to find a file first. It is this site's own,
					// which is at least honest about whose dependencies they are
					// looking at.
					files: { [`${HOME}/package.json`]: sitePackageJson },
					env: { HOME, TERM: "xterm-256color" },
					// A real bundle is bigger than a shell's default idea of a
					// filesystem, and `per-spec` is one archive per root — a
					// `--file package.json` run writes as many as the manifest has
					// dependencies. See `CAPACITY_BYTES` for why there is still a
					// ceiling at all.
					executionLimits: { maxFileSystemBytes: CAPACITY_BYTES },
					// An allow-list rather than the default eighty — see
					// `BASH_COMMANDS` for what comes out and why.
					commands: bashCommands(),
				});

				for (const command of commands) bash.registerCommand(command);

				// One line, through the real parser: enough to prove the tool is
				// actually running here rather than being described, and short
				// enough that the terminal is still empty when you start typing.

				pump();
			})();
		},

		feed: (data) => {
			if (isDisposed) return;

			// A prompt has the terminal, so it has the keys — including Ctrl-C,
			// which at a question means "I am not answering this" rather than
			// "abandon the line". The queue turns it into `QuitError` and the CLI
			// answers that by taking the default it would take under a pipe,
			// which is what happens at a workstation: raw mode means Ctrl-C at a
			// prompt never becomes a signal. The run itself is still
			// interruptible the moment the question is off the screen.
			const sink = foreground;
			if (sink !== undefined) {
				for (const key of decodeKeys(data)) sink.key(key);
				return;
			}

			for (const key of splitKeys(data)) {
				const current = running;

				// Ctrl-C belongs to the command, not to the line under it: it
				// abandons the run rather than waiting in the queue for it.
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
			// Replacing rather than accumulating: attaching a file twice is
			// somebody correcting themselves, not adding a second file.
			void bash?.writeFile(`${HOME}/${file.name}`, file.content);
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

/**
 * Puts the artifact list back in agreement with the filesystem.
 *
 * Run after *every* command, not only after a delete or a rename, because `rm
 * bundle.tgz` and `mv bundle.tgz offline.tgz` are commands like any other and
 * the panel has no way of knowing either was run. Asking the filesystem is the
 * only answer that stays true for commands nobody anticipated — which now
 * includes the three the tree in the panel issues.
 *
 * Two questions, in that order, and the second is only asked when the first
 * comes back short: is each path still a file, and — for the ones that are not
 * — is the *file* still somewhere. A path that is simply gone is the common
 * case and costs one `exists` each, exactly as it did before renaming was
 * possible from the panel.
 *
 * Exported and taking the filesystem rather than the session, because this is
 * the rule the panel's correctness rests on and it is worth pinning without
 * booting a terminal to get at it.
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
 * How deep a hunt for a moved artifact is allowed to go.
 *
 * `stat` follows symlinks and `ln -s` is one line, so `ln -s . loop` is
 * otherwise a page that stops answering the first time somebody renames a
 * bundle: the walk descends through the link into itself for ever. A depth is
 * the cheap way to end that, and thirty-two is far past any tree a run writes —
 * `--layout dir` is two levels under whatever `--out` names.
 */
const WALK_DEPTH = 32;

/**
 * Where each of these files is now, by the filesystem's own name for it.
 *
 * Only reached when an artifact has left the path it was written to, which is
 * why it is a walk rather than something maintained as commands run: a
 * filesystem cannot be asked "where did this file go", so the answer is to look
 * — and looking is cheap exactly when it is needed, because a page that has any
 * artifacts at all has a filesystem holding tens of things.
 *
 * From the root rather than from home, because `--out /tmp/bundles` is a run
 * somebody can do and its artifacts are as real as any other.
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

/** Every file under a directory that the filesystem is willing to name. */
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
 * A bare `\n` moves the cursor down a row and leaves the column where it was,
 * so output written with Unix line endings stair-steps across the screen. Every
 * terminal program pairs it with a carriage return; neither the CLI nor
 * `just-bash` does, because both write to a stream that a TTY driver fixes up
 * on their behalf.
 *
 * Existing `\r\n` pairs are left alone rather than doubled.
 */
const toTerminalNewlines = (text: string): string => text.replace(/\r?\n/g, "\r\n");

/** Output that does not end in a newline would otherwise run into the prompt. */
const endLine = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);

/**
 * The prompt: who you are, and where.
 *
 * `guest` rather than a hostname that suggests a machine — there isn't one,
 * and naming the site would imply the command is running on it. `~` for home,
 * as every shell does: the full path is noise on the line you spend the most
 * time reading, and `pwd` is right there when it is not.
 *
 * Green for the user, dim for the path — the shape every Debian-derived
 * `.bashrc` has shipped for twenty years, in this page's two colours rather
 * than in bash's. It is the only colour the shell emits and it earns it: the
 * prompt is the boundary between what you typed and what came back, and
 * finding that boundary in a wall of monochrome output is the thing you do
 * most.
 *
 * The green is the page's own accent rather than the terminal's idea of green
 * — see `.wterm` in `app.css`, which points the emulator's palette at the
 * theme's tokens. Naming a colour here and matching it there would be two
 * greens that drift; this way there is one.
 */
const promptFor = (cwd: string): string =>
	`${green("user@guest")}:${dim(shortenHome(cwd))}${PROMPT}`;

const dim = (text: string): string => `\u001b[2m${text}\u001b[0m`;

const red = (text: string): string => `\u001b[31m${text}\u001b[0m`;

const describe = (cause: unknown): string =>
	cause instanceof Error ? cause.message : String(cause);
