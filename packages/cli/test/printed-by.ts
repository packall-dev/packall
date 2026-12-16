import { NodeCrypto, NodePath, NodeServices } from "@effect/platform-node";
import * as Cause from "effect/Cause";
import { Command } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";

import { layerArchiver } from "@packall/core/node";
import type { BundleCommand } from "@packall/host/cli";
import { layerPresenter } from "@packall/host/cli";
import { Tty } from "@packall/host/cli";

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
	input: name.length === 1 ? Option.some(name) : Option.none(),
	key: { name, ctrl: false, meta: false, shift: false },
});

/**
 * A terminal that is typed `keys`, in order, then closes its input, as a
 * terminal does when the user ends the session.
 */
export const scriptedTerminal = (
	keys: ReadonlyArray<Terminal.UserInput>,
	prompts: Array<string>,
	onRead?: () => void,
) =>
	Effect.gen(function* () {
		const read = Effect.sync(() => onRead?.());
		// Each prompt opens its own reader. Keep the remaining keys for the next one.
		const input = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
		yield* Queue.offerAll(input, keys);
		yield* Queue.end(input);
		return Terminal.make({
			columns: Effect.succeed(80),
			rows: Effect.succeed(24),
			size: Effect.gen(function* () {
				const queue = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
				yield* Queue.offer(queue, { columns: 80, rows: 24 });
				return queue;
			}),
			readInput: Effect.as(read, input),
			readLine: Effect.as(read, ""),
			display: (text) => Effect.sync(() => void prompts.push(text)),
		});
	});

/** What a run wrote, stream by stream, and how it ended. */
export type RunStreams = {
	/** Both streams, interleaved as they were written, each write joined to the next by a newline. */
	readonly printed: string;
	readonly stdout: string;
	readonly stderr: string;
	readonly prompts: string;
	/** Every call the command made to `Tty.exit`, as `[code, tag]`. */
	readonly exits: ReadonlyArray<readonly [number, string | undefined]>;
	/** Whether the run failed before or around the handler, as a host's exit code reads it. */
	readonly failed: boolean;
	readonly interrupted: boolean;
};

/**
 * Runs `command` with the host services `services`, as a host does: the
 * parser's answers go through `layerPresenter`. Given `keys`, the host can
 * ask, and its terminal is typed them.
 */
export const streamsOf = async <Requirements>(
	command: BundleCommand<Requirements>,
	argv: ReadonlyArray<string>,
	services: Layer.Layer<Requirements>,
	keys?: ReadonlyArray<Terminal.UserInput>,
	locations?: Pick<Tty.Service, "cwd" | "userConfigDir" | "homeDir">,
): Promise<RunStreams> => {
	const lines: Array<string> = [];
	const stdout: Array<string> = [];
	const stderr: Array<string> = [];
	const prompts: Array<string> = [];
	const exits: Array<readonly [number, string | undefined]> = [];
	const out = (text: string) => {
		lines.push(text);
		stdout.push(text);
	};
	const err = (text: string) => {
		lines.push(text);
		stderr.push(text);
	};
	// A console line ends in a newline on its stream, and not in `printed`.
	const capturing: Console.Console = Object.assign(Object.create(globalThis.console), {
		log: (...parts: ReadonlyArray<unknown>) => {
			lines.push(parts.join(" "));
			stdout.push(`${parts.join(" ")}\n`);
		},
		error: (...parts: ReadonlyArray<unknown>) => {
			lines.push(parts.join(" "));
			stderr.push(`${parts.join(" ")}\n`);
		},
	});
	const tty = Layer.succeed(Tty)({
		isInteractive: keys !== undefined,
		canPrompt: keys !== undefined,
		platform: process.platform,
		columns: 80,
		write: err,
		writeOut: out,
		exit: (code, tag) => void exits.push([code, tag]),
		cwd: process.cwd(),
		...locations,
		path: nodePath,
	});

	const exit = await Command.runWith(command, { version: "test" })(argv).pipe(
		Effect.provideService(Console.Console, capturing),
		Effect.provide(
			Layer.mergeAll(
				NodeServices.layer,
				NodeCrypto.layerDigest,
				layerArchiver,
				tty,
				layerPresenter(argv).pipe(Layer.provide(tty)),
				services,
				keys === undefined
					? Layer.empty
					: Layer.effect(Terminal.Terminal)(scriptedTerminal(keys, prompts)),
			),
		),
		Effect.runPromiseExit,
	);

	return {
		printed: lines.join("\n"),
		stdout: stdout.join(""),
		stderr: stderr.join(""),
		prompts: prompts.join(""),
		exits,
		failed: Exit.isFailure(exit),
		interrupted: Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause),
	};
};

/**
 * Runs `command` with the host services `services` and returns what it
 * printed. Given `keys`, the host can ask, and its terminal is typed them.
 */
export const printedBy = async <Requirements>(
	command: BundleCommand<Requirements>,
	argv: ReadonlyArray<string>,
	services: Layer.Layer<Requirements>,
	keys?: ReadonlyArray<Terminal.UserInput>,
): Promise<string> => (await streamsOf(command, argv, services, keys)).printed;
