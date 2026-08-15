/**
 * Everything the CLI reads from `process`.
 *
 * There was one reason to reach for `process` directly — writing to stderr,
 * asking whether it is a terminal and how wide, and knowing where the command
 * was run so paths can be shown the way they were typed. Twelve call sites, all
 * of them the same idea: *this is the host we are attached to*.
 *
 * Collecting them behind a service is what lets the identical command run
 * somewhere that has no `process` at all. The browser supplies a layer that
 * writes into a terminal emulator, reports that emulator's real width, and
 * treats `exit` as a failed run — and every flag, prompt, renderer and summary
 * above it is unchanged, because none of them ever knew.
 *
 * `path` and `cwd` travel here rather than being taken from `Path` separately
 * so that the formatting helpers in `summary.ts` can stay ordinary functions.
 * They are called from inside string-building loops; making them effectful to
 * fetch a path implementation would put a `yield*` in the middle of a template
 * literal, which is a poor trade for a value the caller already has.
 */
import * as Context from "effect/Context";
import type * as Path from "effect/Path";

export declare namespace Tty {
	/** The host the CLI is attached to. */
	export type Service = {
		/**
		 * Whether to draw in place.
		 *
		 * False when output is piped, redirected or captured by CI — the renderer
		 * then emits one line per milestone rather than repainting.
		 */
		readonly isInteractive: boolean;
		/**
		 * Whether a question can be asked.
		 *
		 * Separate from `isInteractive`, which is about the *output* stream. On a
		 * workstation the two coincide and one flag reasonably stood for both;
		 * they are different properties of different streams, and two hosts have
		 * now shown it:
		 *
		 * - `packall … < /dev/null` on a real terminal has a repaintable stderr
		 *   and no stdin. Asking there hangs or fails on end-of-input.
		 * - A browser terminal repaints beautifully and cannot yet be read from,
		 *   because the page's line editor owns the keystrokes.
		 *
		 * The layout prompt is the one that made this matter: it is deliberately
		 * *not* gated behind `--interactive`, so a large `--file` run reaches it
		 * on any host that claims to be interactive.
		 */
		readonly canPrompt: boolean;
		/** Width available for the live line. */
		readonly columns: number;
		/** Writes to the diagnostic stream. Everything human-readable goes here. */
		readonly write: (text: string) => void;
		/** Writes to the data stream, which `--json` keeps clean. */
		readonly writeOut: (text: string) => void;
		/** Reports a failed run. */
		readonly exit: (code: number) => void;
		/** Where the command was run, for rendering paths as they were typed. */
		readonly cwd: string;
		/** Path semantics for this host. Windows-aware on Node, posix in a browser. */
		readonly path: Path.Path;
	};
}

/** Service tag for the host. */
export class Tty extends Context.Service<Tty, Tty.Service>()("@packall/cli/Tty") {}
