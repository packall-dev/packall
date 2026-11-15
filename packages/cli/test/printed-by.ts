import { NodeCrypto, NodePath, NodeServices } from "@effect/platform-node";
import type * as Cause from "effect/Cause";
import { Command } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";

import type { BundleCommand } from "@packall/cli-core";
import { Tty } from "@packall/cli-core";
import { layerArchiver } from "@packall/core/node";

const nodePath = Effect.runSync(
	Effect.provide(
		Effect.gen(function* () {
			return yield* Path.Path;
		}),
		NodePath.layer,
	),
);

/** A key, as a terminal reports one pressed with no modifier. */
export const key = (name: string): Terminal.UserInput => ({
	input: Option.none(),
	key: { name, ctrl: false, meta: false, shift: false },
});

/**
 * A terminal that is typed `keys`, in order, then closes its input, as a
 * terminal does when the user ends the session, and shows nothing.
 */
const scriptedTerminal = (keys: ReadonlyArray<Terminal.UserInput>): Terminal.Terminal =>
	Terminal.make({
		columns: Effect.succeed(80),
		rows: Effect.succeed(24),
		size: Effect.gen(function* () {
			const queue = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
			yield* Queue.offer(queue, { columns: 80, rows: 24 });
			return queue;
		}),
		readInput: Effect.gen(function* () {
			const queue = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
			yield* Queue.offerAll(queue, keys);
			yield* Queue.end(queue);
			return queue;
		}),
		readLine: Effect.succeed(""),
		display: () => Effect.void,
	});

/**
 * Runs `command` with the host services `services` and returns what it
 * printed. Given `keys`, the host can ask, and its terminal is typed them.
 */
export const printedBy = async <Requirements>(
	command: BundleCommand<Requirements>,
	argv: ReadonlyArray<string>,
	services: Layer.Layer<Requirements>,
	keys?: ReadonlyArray<Terminal.UserInput>,
): Promise<string> => {
	const lines: Array<string> = [];
	const capturing: Console.Console = Object.assign(Object.create(globalThis.console), {
		log: (...parts: ReadonlyArray<unknown>) => void lines.push(parts.join(" ")),
		error: (...parts: ReadonlyArray<unknown>) => void lines.push(parts.join(" ")),
	});
	const tty = Layer.succeed(Tty)({
		isInteractive: keys !== undefined,
		canPrompt: keys !== undefined,
		platform: process.platform,
		columns: 80,
		write: (text) => void lines.push(text),
		writeOut: (text) => void lines.push(text),
		exit: () => {},
		cwd: process.cwd(),
		path: nodePath,
	});

	await Command.runWith(command, { version: "test" })(argv).pipe(
		Effect.ignore,
		Effect.provideService(Console.Console, capturing),
		Effect.provide(
			Layer.mergeAll(
				NodeServices.layer,
				NodeCrypto.layerDigest,
				layerArchiver,
				tty,
				services,
				keys === undefined
					? Layer.empty
					: Layer.succeed(Terminal.Terminal)(scriptedTerminal(keys)),
			),
		),
		Effect.runPromise,
	);

	return lines.join("\n");
};
