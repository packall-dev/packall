import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { layerArchiver } from "@packall/core/node";
import type { BundleCommand } from "../command.js";
import { cliConfig } from "../configs/cli.config.js";
import type { Npmrc } from "../npmrc.js";
import type { Transport } from "../transport.js";
import { layerNpmrc } from "./npmrc.js";
import { layerTransport } from "./transport.js";
import { layerTty } from "./tty.js";

// Everything platform-shaped, in one place. `Archiver` sits here rather than
// with the registry because which tar writer packs the bundle is a property of
// where the tool is running, exactly like which filesystem it reads; `Tty` is
// the same idea for the terminal it is attached to, and `Transport` for the
// socket it opens.
//
// This list is the entire difference between the CLI and the browser running
// the identical command.
const platform = Layer.mergeAll(NodeServices.layer, layerArchiver);

/** Runs `command` against this process: its arguments, its terminal, its signals. */
export const main = (command: BundleCommand<Npmrc | Transport>): void =>
	Command.run(command, { version: cliConfig.version }).pipe(
		Effect.provide(
			Layer.mergeAll(
				platform,
				layerNpmrc,
				layerTransport,
				layerTty.pipe(Layer.provide(platform)),
			),
		),
		// `runMain` is what wires SIGINT and SIGTERM to fiber interruption, which is
		// what closes the scope holding the staging directory. Without it, Ctrl-C
		// halfway through a thousand-package download leaves the whole tree behind.
		NodeRuntime.runMain,
	);
