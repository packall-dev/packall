/**
 * A question, drawn by a host with no `process` — which is what a page is.
 *
 * The layers here are the runner's own, and the prompt is Effect's own. That
 * combination is the whole point: what shipped broken was not the terminal and
 * not the resolver but the seam between them, where Effect's prompts read
 * `process.platform` off the global to pick their figures. In a tab there is no
 * `process`, so `packall react --interactive` resolved its spec and then died
 * on `ReferenceError: process is not defined` at the question it had done the
 * resolving in order to ask. `layerTty` announcing its platform is what closes
 * that, and this is the assertion that it still does.
 *
 * `delete` rather than `= undefined`: an undefined binding still exists, so
 * reading through it is a `TypeError`. A page has no binding at all, and that
 * different failure is the one that shipped — a dev server, which leaves a
 * `process` object lying around, never reproduced it.
 */
import { Prompt } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InMemoryFs } from "just-bash/browser";
import { afterEach, expect, it } from "vitest";

import { Tty } from "@packall/host/cli";
import { layerTty } from "../src/lib/browser/console";
import { layerFileSystem } from "../src/lib/browser/file-system";
import { layerPath } from "../src/lib/browser/path";
import type { TerminalInput } from "../src/lib/browser/services";
import { layerTerminal } from "../src/lib/browser/services";

/** The global as this file is allowed to see it: one property, optional. */
type Host = { process?: { platform?: string | undefined } | undefined };

const hostGlobal: Host = globalThis;
const real = hostGlobal.process;

afterEach(() => {
	hostGlobal.process = real;
});

const HOME = "/home/user";

/**
 * A keyboard that answers at once.
 *
 * `acquire` is called with the sink the prompt is listening on, and offering a
 * key from inside it is safe: the queue exists before the sink does, so the key
 * is buffered and the prompt still draws its first frame before reading it.
 */
const answerImmediately = (...names: ReadonlyArray<string>): TerminalInput => ({
	acquire: (sink) => {
		for (const name of names)
			sink.key({ input: undefined, name, ctrl: false, meta: false, shift: false });
		return () => {};
	},
});

it("draws a select prompt in a host that has no process, and reads past Escape", async () => {
	const frames: Array<string> = [];
	const path = layerPath(() => HOME);
	const layers = Layer.mergeAll(
		layerTty({
			args: [],
			write: () => {},
			writeOut: () => {},
			columns: 80,
			cwd: HOME,
		}).pipe(Layer.provide(path)),
		layerTerminal({
			write: (text) => void frames.push(text),
			columns: 80,
			rows: 24,
			input: answerImmediately("escape", "return"),
		}),
		layerFileSystem(new InMemoryFs(), { cwd: HOME }),
		path,
	);

	delete hostGlobal.process;

	const answer = await Effect.runPromise(
		Effect.gen(function* () {
			// The layer that publishes the platform, taken first for the same
			// reason the runner takes it first: nothing below it may ask before
			// it exists.
			const tty = yield* Tty;
			const chosen = yield* Prompt.run(
				Prompt.Select({
					message: "Bundle which?",
					choices: [
						{ title: "linux-x64", value: "linux-x64" },
						{ title: "darwin-arm64", value: "darwin-arm64" },
					],
				}),
			);
			return { platform: tty.platform, chosen };
		}).pipe(Effect.provide(layers), Effect.orDie),
	);

	expect(answer.platform).toBe("browser");
	expect(answer.chosen).toBe("linux-x64");
	// A browser is not `win32`, so the prompt draws the unicode pointer rather
	// than the ASCII one Windows terminals get. Asserting on the figure is
	// asserting that the platform reached Effect at all.
	expect(frames.join("")).toContain("❯");
});
