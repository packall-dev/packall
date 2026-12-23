import * as Context from "effect/Context";
import type * as Path from "effect/Path";

export declare namespace Tty {
	export type Service = {
		/** Whether stderr is a terminal. Prompts and progress both use it. */
		readonly isInteractive: boolean;
		/** Whether stdin is a terminal available for questions. */
		readonly canPrompt: boolean;
		/** Whether stdout can show styled help, independently of stderr. */
		readonly stdoutIsTerminal?: boolean | undefined;
		/** The host's terminal settings. A browser shell supplies its own environment. */
		readonly env?: Readonly<Record<string, string | undefined>> | undefined;
		/**
		 * What this host calls itself: `process.platform` on Node, `browser` in a page. Read only
		 * by `announcePlatform`.
		 */
		readonly platform: string;
		/** Width available for the live line. */
		readonly columns: number;
		/** Writes to the diagnostic stream, which takes everything human-readable. */
		readonly write: (text: string) => void;
		/** Writes to the data stream, which `--json` keeps clean. */
		readonly writeOut: (text: string) => void;
		/** Reports a failed run, with the error's `_tag` if it has one. */
		readonly exit: (code: number, tag?: string) => void;
		readonly cwd: string;
		readonly userConfigDir?: string | undefined;
		readonly homeDir?: string | undefined;
		/**
		 * Path semantics for this host: Windows-aware on Node, POSIX in a browser. Held here so the
		 * summary's formatting helpers can stay ordinary functions.
		 */
		readonly path: Path.Path;
	};
}

export class Tty extends Context.Service<Tty, Tty.Service>()("@packall/host/Tty") {}

/**
 * Defines `process.platform` where the host has none. Every host layer calls this while it is being
 * built.
 *
 * Effect's prompts choose between Unicode and ASCII glyphs by reading `process.platform` without a
 * `typeof` guard, and no service or prompt option can intercept that read. In a page the first
 * question would fail with `ReferenceError: process is not defined`.
 *
 * On Node this changes nothing. A browser gets the smallest object that answers the question.
 */
export const announcePlatform = (platform: string): void => {
	const host: { process?: { platform?: string | undefined } | undefined } = globalThis;
	if (host.process === undefined) host.process = { platform };
	else host.process.platform ??= platform;
};
