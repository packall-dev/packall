/**
 * Effect's prompts read `process.platform` to pick their figures unless the terminal announces a
 * platform. A page has no `process`, so without `layerTty` a prompt dies with a `ReferenceError`.
 *
 * `delete` rather than `= undefined`: an undefined binding still exists, so reading through it is a
 * `TypeError` and not the failure a page produces.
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

type Host = { process?: { platform?: string | undefined } | undefined };

const hostGlobal: Host = globalThis;
const real = hostGlobal.process;

afterEach(() => {
	hostGlobal.process = real;
});

const HOME = "/home/user";

/**
 * A keyboard that answers at once. The prompt's queue exists before `acquire` is called, so the
 * keys are buffered and the prompt still draws its first frame before it reads them.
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
			// Publishes the platform, so it comes before anything that asks for it.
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
	// Windows terminals get an ASCII pointer, so this figure shows that the platform reached
	// Effect.
	expect(frames.join("")).toContain("❯");
});
