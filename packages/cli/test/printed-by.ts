import { NodeCrypto, NodePath, NodeServices } from "@effect/platform-node";
import { Command } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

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

/** Runs `command` with the host services `services` and returns what it printed. */
export const printedBy = async <Requirements>(
	command: BundleCommand<Requirements>,
	argv: ReadonlyArray<string>,
	services: Layer.Layer<Requirements>,
): Promise<string> => {
	const lines: Array<string> = [];
	const capturing: Console.Console = Object.assign(Object.create(globalThis.console), {
		log: (...parts: ReadonlyArray<unknown>) => void lines.push(parts.join(" ")),
		error: (...parts: ReadonlyArray<unknown>) => void lines.push(parts.join(" ")),
	});
	const tty = Layer.succeed(Tty)({
		isInteractive: false,
		canPrompt: false,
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
			),
		),
		Effect.runPromise,
	);

	return lines.join("\n");
};
