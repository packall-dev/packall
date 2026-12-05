import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { BadArgument, PlatformError } from "effect/PlatformError";
import * as ChildProcess from "effect/process/ChildProcessSpawner";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";

import { Transport } from "@packall/cli-core";
import { emptyNpmrc, parseNpmrc, strictTls, TransportFailureVisibility } from "@packall/npm";
import { Npmrc } from "@packall/npm/command";
import type { Writer } from "./console.js";

const withoutUserAgent = Layer.effect(HttpClient.HttpClient)(
	Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient;
		return HttpClient.mapRequest(client, HttpClientRequest.removeHeader("user-agent"));
	}),
);

/**
 * `fetch`, which is the only transport a browser has.
 *
 * **Trace propagation is switched off, and it has to be.** `HttpClient`
 * propagates W3C trace context by default, adding `traceparent` and `b3`
 * headers to every request. Neither is CORS-safelisted, so their presence turns
 * a plain `GET` into a *preflighted* one — and `registry.npmjs.org` does not
 * answer the `OPTIONS` preflight, so every request fails with a bare "Failed to
 * fetch" that names nothing. The registry is reachable and the URL is right;
 * the headers are what it refuses.
 *
 * Worth knowing because the symptom points nowhere near the cause: the same
 * request without those two headers succeeds, which makes it look like the
 * transport rather than the tracer.
 *
 * It costs nothing here — there is no collector on the other end of a browser
 * tab to correlate spans with.
 *
 * **`user-agent` is dropped for the same reason.** Every command sets one, and it
 * is not CORS-safelisted either: a browser that sends it preflights the
 * request, and neither `registry.npmjs.org`, `pypi.org` nor
 * `files.pythonhosted.org` allows the header in its answer. Chromium already
 * leaves it out of a `fetch`, so a run there loses nothing it sent.
 *
 * The options are accepted and ignored, both of them, and for the same reason:
 * they configure a connection, and `fetch` does not let a page near one. On Node
 * `requestTimeoutMs` bounds the *connect* phase through the dispatcher, and
 * `tls` decides what the socket trusts; here there is only whole-request abort,
 * which the registry backend already applies, and the browser's own trust store,
 * which is not ours to argue with.
 */
export const layerTransport: Layer.Layer<Transport> = Layer.succeed(Transport)({
	layerFor: () =>
		withoutUserAgent.pipe(
			Layer.provide(FetchHttpClient.layer),
			Layer.provideMerge(Layer.succeed(HttpClient.TracerPropagationEnabled)(false)),
		),
	canProbeRoot: false,
	// `registry.npmjs.org` exposes no header to a page, `Content-Range` included.
	readsEveryHeader: false,
	// A rejected fetch may hide an HTTP response; see notes/traps.md.
	failureVisibility: TransportFailureVisibility.Opaque,
});

/**
 * The `.npmrc` in force.
 *
 * A browser cannot discover one — no home directory, no working directory, no
 * environment — so it does not pretend to search. There are exactly two
 * answers: the file `--npmrc` pointed at, or nothing.
 *
 * The file is read through `FileSystem`, which in a page is made of what was
 * attached. So the flag means here what it means anywhere — read *that* file —
 * rather than being intercepted and handed a string from somewhere else.
 * `Flag.File` has already established the file exists by the time this runs,
 * so a read that fails at this point is a defect rather than a condition.
 *
 * `env` is empty rather than absent: `${NPM_TOKEN}` in an attached file expands
 * to nothing here, because there is no environment for it to come from. That is
 * the truth, and the CLI already treats an empty token as no credentials rather
 * than sending `Bearer `.
 */
export const layerNpmrc: Layer.Layer<Npmrc> = Layer.succeed(Npmrc)({
	load: (explicitPath) =>
		Effect.gen(function* () {
			if (explicitPath === undefined)
				return { config: emptyNpmrc, sources: [], tls: strictTls, warnings: [] };

			const fileSystem = yield* FileSystem.FileSystem;
			const content = yield* Effect.orDie(fileSystem.readFileString(explicitPath));

			// `strict-ssl`, `ca` and `cafile` are read on a workstation and settle
			// what the socket trusts. A tab has no socket to settle, so reporting
			// them as resolved would be a claim about a connection this runner does
			// not make — `layerTransport` above says the same thing from its end.
			return {
				config: parseNpmrc(content, {}),
				sources: [explicitPath],
				tls: strictTls,
				warnings: [],
			};
		}),
});

/**
 * A keystroke, in the vocabulary Effect's prompts speak.
 *
 * The same shape as `Terminal.UserInput` with the `Option` unwrapped, so the
 * decoding — which is ordinary string work, and the part worth testing — has no
 * reason to know about Effect. `input` is the character that was typed, and is
 * absent for a key that is not one: a text prompt appends it verbatim, so
 * handing it `\u001b[A` would put the arrow key in the answer.
 */
export type TerminalKey = {
	readonly input: string | undefined;
	readonly name: string;
	readonly ctrl: boolean;
	readonly meta: boolean;
	readonly shift: boolean;
};

/** Where the keys go while a prompt has the terminal. */
export type InputSink = {
	readonly key: (key: TerminalKey) => void;
};

/**
 * The keyboard, borrowed.
 *
 * A prompt is a foreground process: for as long as one is on screen the
 * keystrokes are its, and the line editor does not see them — which is what a
 * shell does when it runs anything. `acquire` takes the keyboard and returns
 * the function that gives it back, which is called when the prompt's scope
 * closes whether it was answered, abandoned or interrupted.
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
 * The terminal Effect's prompts ask for, which a page can genuinely be.
 *
 * `Prompt.Environment` is `FileSystem | Path | Terminal` — no `process`, no raw
 * mode, no Node — and the whole of what `Terminal` wants for a prompt is a size,
 * somewhere to draw, and a queue of keys. All three are things a terminal in a
 * tab has; the reason this was a stub for so long was not capability but
 * routing, and that lives in the session.
 *
 * `readInput` is a **queue** rather than a single read, so it is opened for the
 * length of one prompt and ended when the prompt lets go. Ctrl-C and Ctrl-D end
 * it, which is what the Node terminal does too: `Prompt.run` turns the ended
 * queue into `QuitError`, and the CLI answers that by taking the default it
 * would have taken under a pipe. So interrupting a question declines it rather
 * than killing the run — the same as at a workstation, where raw mode means
 * Ctrl-C at a prompt never becomes a signal.
 *
 * `readLine` is the one thing left unimplemented, and nothing reaches it:
 * prompts read keys, and *lines* belong to the shell's own editor, which is
 * already reading them two layers up. `QuitError` is the terminal's own word
 * for "no more input", which is true of a stream somebody else is holding.
 */
export const layerTerminal = (options: TerminalOptions): Layer.Layer<Terminal.Terminal> =>
	Layer.succeed(Terminal.Terminal)(
		Terminal.make({
			columns: Effect.succeed(options.columns),
			rows: Effect.succeed(options.rows),
			// One size, the one the run started with: the renderer reads the width
			// once per run, so a resize during it has nothing to update.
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
								Queue.offerUnsafe(queue, toUserInput(key));
								// Offered first, then ended: the prompt still sees
								// the keystroke, and the read after it is the one
								// that reports end of input.
								if (endsInput(key)) Queue.endUnsafe(queue);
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

/** Ctrl-C and Ctrl-D, which is Effect's own rule for when a terminal stops answering. */
const endsInput = (key: TerminalKey): boolean => key.ctrl && (key.name === "c" || key.name === "d");

/**
 * No subprocesses.
 *
 * Required by the command's environment and never reached. `make` derives the
 * convenience operations from `spawn`, so failing there fails all of them with
 * one message.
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
