import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";

import { announcePlatform, Tty } from "@packall/host/cli";
import { HOME } from "./path.js";

/** Somewhere to put text the command produced. */
export type Writer = (text: string) => void;

export type ConsoleOptions = {
	readonly env?: Readonly<Record<string, string | undefined>> | undefined;
	readonly stdinAvailable?: boolean | undefined;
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
	/**
	 * The exit code the handler asked for, so the shell's `$?` is the CLI's, and
	 * the error's `_tag` if it has one.
	 */
	readonly onExit?: ((code: number, tag?: string) => void) | undefined;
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
 * `log` and `error` are kept apart, because they are stdout and stderr: a
 * requested `--help` or `--version` goes to `log`, while a bad flag's help and
 * the `ERROR` block after it go to `error`. So `packall --help > help.txt`
 * captures the help, and `packall --nonsense > out.txt` captures nothing.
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
 * A shell command with input of its own cannot borrow the keyboard.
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
				canPrompt: options.stdinAvailable ?? true,
				env: options.env,
				platform: PLATFORM,
				columns: options.columns,
				write: options.write,
				writeOut: options.writeOut,
				exit: (code, tag) => options.onExit?.(code, tag),
				cwd: options.cwd,
				homeDir: HOME,
				userConfigDir: path.join(HOME, ".config"),
				path,
			};
		}),
	);
