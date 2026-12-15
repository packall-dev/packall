import { NodeCrypto, NodeRuntime, NodeServices } from "@effect/platform-node";
import { CliError } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { layerArchiver } from "@packall/core/node";
import type { Transport } from "@packall/plugin";
import type { BundleCommand } from "../cli/command.js";
import { exitCodeOf } from "../cli/failure.js";
import { runCommand } from "../cli/invocation.js";
import { layerTransport } from "./transport.js";
import { layerTty } from "./tty.js";

// Everything platform-shaped, in one place. `Archiver` sits here rather than
// with the registry because which tar writer packs the bundle is a property of
// where the tool is running, exactly like which filesystem it reads; `Tty` is
// the same idea for the terminal it is attached to, and `Transport` for the
// socket it opens.
//
// This list and `host` are the entire difference between the CLI and the
// browser running the identical command.
const platform = Layer.mergeAll(NodeServices.layer, NodeCrypto.layerDigest, layerArchiver);

/**
 * Runs `command` against this process: its arguments, its terminal, its signals.
 *
 * `host` supplies what the command's plugins ask of the host beyond a
 * `Transport`, such as npm's `Npmrc`.
 */
export const main = <Requirements>(
	command: BundleCommand<Requirements | Transport>,
	host: Layer.Layer<Requirements>,
): void =>
	runCommand<Requirements | Transport>(command, process.argv.slice(2)).pipe(
		// The parser has printed the help and the reason by the time it fails;
		// what is left to decide is the exit code.
		Effect.catchIf(CliError.isCliError, (error) =>
			Effect.sync(() => {
				process.exitCode = exitCodeOf(error);
			}),
		),
		Effect.provide(
			Layer.mergeAll(platform, host, layerTransport, layerTty.pipe(Layer.provide(platform))),
		),
		// `runMain` is what wires SIGINT and SIGTERM to fiber interruption, which is
		// what closes the scope holding the staging directory. Without it, Ctrl-C
		// halfway through a thousand-package download leaves the whole tree behind.
		NodeRuntime.runMain,
	);
