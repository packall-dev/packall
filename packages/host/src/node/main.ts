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

// Everything that depends on the platform the tool runs on. This list and `host` are the entire
// difference between the CLI and the browser running the same command.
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
		// The parser has already printed the help and the reason.
		Effect.catchIf(CliError.isCliError, (error) =>
			Effect.sync(() => {
				process.exitCode = exitCodeOf(error);
			}),
		),
		Effect.provide(
			Layer.mergeAll(platform, host, layerTransport, layerTty.pipe(Layer.provide(platform))),
		),
		// `runMain` turns SIGINT and SIGTERM into fiber interruption, which closes the scope
		// holding the staging directory. Without it, Ctrl-C during a download leaves the staged
		// files behind.
		NodeRuntime.runMain,
	);
