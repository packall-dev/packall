import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { BadArgument, PlatformError } from "effect/PlatformError";
import * as ChildProcess from "effect/process/ChildProcessSpawner";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";

import { emptyNpmrc, Npmrc, parseNpmrc, strictTls } from "@packall/npm";
import type { Writer } from "./console.js";

/**
 * The `.npmrc` in force: only the path supplied by the flag or configuration. A path from
 * configuration bypasses `Flag.File`, so a missing or unreadable file is skipped, as in the Node
 * loader.
 *
 * `env` is empty, so `${NPM_TOKEN}` expands to nothing. The CLI treats an empty token as no
 * credentials.
 */
export const layerNpmrc: Layer.Layer<Npmrc> = Layer.succeed(Npmrc)({
	load: (explicitPath) =>
		Effect.gen(function* () {
			const empty = { config: emptyNpmrc, sources: [], tls: strictTls, warnings: [] };
			if (explicitPath === undefined) return empty;

			const fileSystem = yield* FileSystem.FileSystem;
			const content = yield* Effect.option(fileSystem.readFileString(explicitPath));
			if (Option.isNone(content)) return empty;

			// `strict-ssl`, `ca` and `cafile` settle what a socket trusts, and a page has no say in
			// that.
			return {
				config: parseNpmrc(content.value, {}),
				sources: [explicitPath],
				tls: strictTls,
				warnings: [],
			};
		}),
});

/**
 * A keystroke, in the vocabulary Effect's prompts use: `Terminal.UserInput` with the `Option`
 * unwrapped. `input` is absent for a key that types no character, because a text prompt appends it
 * verbatim.
 */
export type TerminalKey = {
	readonly input: string | undefined;
	readonly name: string;
	readonly ctrl: boolean;
	readonly meta: boolean;
	readonly shift: boolean;
};

export type InputSink = {
	readonly key: (key: TerminalKey) => void;
};

/**
 * The keyboard, borrowed while a prompt is on screen. `acquire` takes it and returns the function
 * that gives it back, which runs when the prompt's scope closes, however it closes.
 */
export type TerminalInput = {
	readonly acquire: (sink: InputSink) => () => void;
};

export type TerminalOptions = {
	readonly write: Writer;
	readonly columns: number;
	readonly rows: number;
	readonly input: TerminalInput;
};

/**
 * The terminal Effect's prompts ask for: a size, somewhere to draw, and a queue of keys.
 *
 * `readInput` returns a queue that lasts for one prompt. As on Node, Ctrl-C and Ctrl-D end it and
 * cancel the run. Escape does neither, because it starts the key sequence that leaves the terminal.
 *
 * `readLine` fails with `QuitError`. Prompts read keys, and the shell's own editor reads lines.
 */
export const layerTerminal = (options: TerminalOptions): Layer.Layer<Terminal.Terminal> =>
	Layer.succeed(Terminal.Terminal)(
		Terminal.make({
			columns: Effect.succeed(options.columns),
			rows: Effect.succeed(options.rows),
			// The renderer reads the width once per run, so a resize during it changes nothing.
			size: Effect.gen(function* () {
				const queue = yield* Queue.sliding<Terminal.Size, Cause.Done>(1);
				Queue.offerUnsafe(queue, { columns: options.columns, rows: options.rows });
				yield* Effect.addFinalizer(() => Effect.sync(() => Queue.endUnsafe(queue)));
				return queue;
			}),
			readLine: Effect.fail(new Terminal.QuitError()),
			readInput: Effect.gen(function* () {
				const queue = yield* Queue.make<Terminal.UserInput, Cause.Done>();

				yield* Effect.acquireRelease(
					Effect.sync(() =>
						options.input.acquire({
							key: (key) => {
								if (key.name === "escape") return;
								if (endsInput(key)) Queue.endUnsafe(queue);
								else Queue.offerUnsafe(queue, toUserInput(key));
							},
						}),
					),
					(release) => Effect.sync(release),
				);

				return queue;
			}),
			display: (text: string) => Effect.sync(() => options.write(text)),
		}),
	);

const toUserInput = (key: TerminalKey): Terminal.UserInput => ({
	input: Option.fromUndefinedOr(key.input),
	key: { name: key.name, ctrl: key.ctrl, meta: key.meta, shift: key.shift },
});

const endsInput = (key: TerminalKey): boolean => key.ctrl && (key.name === "c" || key.name === "d");

/**
 * A page has no subprocesses. `make` derives the other operations from `spawn`, so all of them fail
 * with one message.
 */
export const layerChildProcessSpawner: Layer.Layer<ChildProcess.ChildProcessSpawner> =
	Layer.succeed(ChildProcess.ChildProcessSpawner)(
		ChildProcess.make(() =>
			Effect.fail(
				new PlatformError(
					new BadArgument({
						module: "ChildProcessSpawner",
						method: "spawn",
						description: "a browser has no subprocesses",
					}),
				),
			),
		),
	);
