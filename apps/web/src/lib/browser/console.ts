/**
 * Where the running command's output goes.
 *
 * The CLI writes through three channels and each has a different destination
 * here, which is the whole reason this file exists rather than one `write`
 * callback: `Stdio` is what the framework itself prints, `Console` is what its
 * help renderer prints, and `Tty` is what the handler prints — the progress
 * line and the closing summary.
 *
 * The split that matters is stdout against stderr, and it is the same split a
 * real shell makes. The progress line and the summary are stderr: they stream
 * straight to the screen as they are produced, because a progress line
 * collected and printed at the end is not a progress line. `--json`, `--help`
 * and `--version` are stdout: they are the command's *value*, so they are
 * returned to the shell, which means `packall --json > report.json` writes a
 * file and `packall --help | head -20` pipes.
 */
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";

import { announcePlatform, Tty } from "@packall/cli";

/** Somewhere to put text the command produced. */
export type Writer = (text: string) => void;

export type ConsoleOptions = {
	/** Arguments, as they would follow `packall` on a command line. */
	readonly args: ReadonlyArray<string>;
	/** stderr — streamed to the screen as it is written. */
	readonly write: Writer;
	/** stdout — collected, and returned to the shell so redirects and pipes work. */
	readonly writeOut: Writer;
	/** Columns available to the live progress line. */
	readonly columns: number;
	/** The shell's working directory, which paths are reported relative to. */
	readonly cwd: string;
	/** The exit code the handler asked for, so the shell's `$?` is the CLI's. */
	readonly onExit?: ((code: number) => void) | undefined;
};

/** What this host calls itself. Not one of npm's `os` values, and not meant to be. */
const PLATFORM = "browser";

const decoder = new TextDecoder();

/** A sink that forwards everything written to it. */
const sinkTo = (write: Writer): Sink.Sink<void, string | Uint8Array, never, never> =>
	Sink.forEach((chunk: string | Uint8Array) =>
		Effect.sync(() => write(typeof chunk === "string" ? chunk : decoder.decode(chunk))),
	);

/**
 * What the CLI framework prints: `--help`, usage errors, `--version`.
 *
 * Through `Console`, not through `Stdio` — which is worth stating because the
 * opposite is the obvious assumption. `Stdio` carries the *arguments*; the help
 * renderer reaches for `Console.log`, and a browser's default console sends
 * that to devtools where nobody watching the page will see it.
 *
 * `log` and `error` are kept apart, and the split is not cosmetic: the
 * framework prints the help document with `log` and the `ERROR` block that
 * follows a bad flag with `error`, which on a real terminal is the difference
 * between `packall --help > help.txt` capturing the help and capturing the
 * complaint as well. Verified against the Node build, which puts 45 lines on
 * stdout and three on stderr for `--nonsense`.
 *
 * Built on the real console rather than replacing it, so anything this project
 * does not care about still behaves normally while debugging.
 */
export const layerConsole = (options: ConsoleOptions): Layer.Layer<never> => {
	const forwarding: Console.Console = Object.assign(Object.create(globalThis.console), {
		log: (...args: ReadonlyArray<unknown>) => options.writeOut(`${args.join(" ")}\n`),
		error: (...args: ReadonlyArray<unknown>) => options.write(`${args.join(" ")}\n`),
	});

	return Layer.succeed(Console.Console)(forwarding);
};

/** Arguments in, and the streams the framework may write to. */
export const layerStdio = (options: ConsoleOptions): Layer.Layer<Stdio.Stdio> =>
	Layer.succeed(Stdio.Stdio)(
		Stdio.make({
			args: Effect.succeed([...options.args]),
			stdout: () => sinkTo(options.writeOut),
			stderr: () => sinkTo(options.write),
			stdin: Stream.empty,
		}),
	);

/**
 * What the handler prints: the progress line, warnings, the summary.
 *
 * `isInteractive` is true because a browser terminal *is* interactive — it can
 * repaint a line in place, which is the whole reason the renderer distinguishes
 * the two modes. `exit` does not end anything — there is no process — but the
 * code is kept, because it is the CLI's own answer to "did this work" and the
 * shell's `$?` should be that answer rather than a guess made outside it.
 *
 * `canPrompt` is the *other* question — may this stream be read from — and it
 * is true for the same reason: the session hands the keyboard to a prompt for
 * as long as one is on screen, so the CLI's questions are asked and answered
 * here exactly as they are at a workstation. See `layerTerminal`.
 *
 * `platform` is what this host calls itself, and saying it is not decorative:
 * `announcePlatform` is what keeps those questions from throwing. See its own
 * note — a page has no `process`, and Effect's prompts read one directly.
 */
export const layerTty = (options: ConsoleOptions): Layer.Layer<Tty, never, Path.Path> =>
	Layer.effect(Tty)(
		Effect.gen(function* () {
			const path = yield* Path.Path;

			announcePlatform(PLATFORM);

			return {
				isInteractive: true,
				canPrompt: true,
				platform: PLATFORM,
				columns: options.columns,
				write: options.write,
				writeOut: options.writeOut,
				exit: (code: number) => options.onExit?.(code),
				cwd: options.cwd,
				path,
			};
		}),
	);
