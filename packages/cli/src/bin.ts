/**
 * Executable entry point for `npmb`.
 *
 * `NodeRuntime.runMain` is what wires SIGINT and SIGTERM to fiber
 * interruption. That is not a nicety: it is what guarantees the scoped temp
 * directory is cleaned up when somebody hits Ctrl-C halfway through a
 * thousand-package download.
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { layerArchiver } from "@packall/core/node";
import { cli } from "./command.js";
import { layerNpmrc, layerTransport, layerTty } from "./node/index.js";

// Everything platform-shaped, in one place. `Archiver` sits here rather than
// with the registry because which tar writer packs the bundle is a property of
// where the tool is running, exactly like which filesystem it reads; `Tty` is
// the same idea for the terminal it is attached to, and `Transport` for the
// socket it opens.
//
// This list is the entire difference between the CLI and the browser running
// the identical command.
const platform = Layer.mergeAll(NodeServices.layer, layerArchiver);

cli.pipe(
	Effect.provide(
		Layer.mergeAll(
			platform,
			layerNpmrc,
			layerTransport,
			layerTty.pipe(Layer.provide(platform)),
		),
	),
	NodeRuntime.runMain,
);
