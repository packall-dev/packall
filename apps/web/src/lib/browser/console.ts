import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";

import { announcePlatform, Tty } from "@packall/host/cli";
import { HOME } from "./path.js";

export type Writer = (text: string) => void;

export type ConsoleOptions = {
	readonly env?: Readonly<Record<string, string | undefined>> | undefined;
	readonly stdinAvailable?: boolean | undefined;
	/** As they would follow `packall` on a command line. */
	readonly args: ReadonlyArray<string>;
	/** stderr, streamed to the screen as it is written. */
	readonly write: Writer;
	/** stdout, collected and returned to the shell so redirects and pipes work. */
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

/** Not one of npm's `os` values. */
const PLATFORM = "browser";

const decoder = new TextDecoder();

const sinkTo = (write: Writer): Sink.Sink<void, string | Uint8Array, never, never> =>
	Sink.forEach((chunk: string | Uint8Array) =>
		Effect.sync(() => write(typeof chunk === "string" ? chunk : decoder.decode(chunk))),
	);

/**
 * What the CLI framework prints: `--help`, usage errors, `--version`. The help renderer writes to
 * `Console`, not to `Stdio`, and a browser's default console sends that to devtools.
 *
 * `log` is stdout and `error` is stderr, so `packall --help > help.txt` captures the help and
 * `packall --nonsense > out.txt` captures nothing.
 */
export const layerConsole = (options: ConsoleOptions): Layer.Layer<never> => {
	const forwarding: Console.Console = Object.assign(Object.create(globalThis.console), {
		log: (...args: ReadonlyArray<unknown>) => options.writeOut(`${args.join(" ")}\n`),
		error: (...args: ReadonlyArray<unknown>) => options.write(`${args.join(" ")}\n`),
	});

	return Layer.succeed(Console.Console)(forwarding);
};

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
 * `isInteractive` is true because this terminal can repaint a line in place. `exit` ends nothing,
 * but its code becomes the shell's `$?`. `platform` is passed on by `announcePlatform`, without
 * which Effect's prompts throw in a page.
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
