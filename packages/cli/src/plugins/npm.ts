import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { layer, NpmEcosystem, preflightTimeoutFor } from "@packall/registry-npm";
import { FlagGroup } from "../descriptors.js";
import { Npmrc } from "../npmrc.js";
import { definePlugin } from "../plugin.js";
import { Transport } from "../transport.js";

const { id } = new NpmEcosystem();

/** The flags only npm reads. */
export const npmDescriptors = {
	optional: {
		name: "optional",
		description:
			"Follow optionalDependencies. On by default — this is where per-platform native binaries live",
		group: FlagGroup.Selection,
		type: { _tag: "Boolean", default: true },
		ecosystem: id,
	},
	peer: {
		name: "peer",
		description: "Follow non-optional peerDependencies",
		group: FlagGroup.Selection,
		type: { _tag: "Boolean", default: true },
		ecosystem: id,
	},
} as const;

/**
 * npm, as a command takes it: the rules of `NpmEcosystem`, the registry
 * backend of `@packall/registry-npm`, and `--optional` and `--peer`.
 *
 * The host supplies `Npmrc`, which finds the `.npmrc` in force, and
 * `Transport`, which opens the connection that configuration describes.
 */
export const npmPlugin = definePlugin({
	id,
	descriptors: npmDescriptors,
	ecosystem: ({ config, flags, platforms }) =>
		new NpmEcosystem({
			optional: flags.optional,
			peer: flags.peer,
			dev: !config.prod,
			platforms,
		}),
	preflightTimeoutMs: (requestTimeoutMs) => preflightTimeoutFor({}, requestTimeoutMs),
	backend: ({ config }) =>
		Effect.gen(function* () {
			const transport = yield* Transport;
			const npmrc = yield* Npmrc;
			const loaded = yield* npmrc.load(Option.getOrUndefined(config.npmrc));

			return {
				warnings: loaded.warnings,
				layer: layer({
					registry: Option.getOrUndefined(config.registry),
					npmrc: loaded.config,
					requestTimeoutMs: config.timeout,
					retry: {
						maxRetries: Math.max(0, config.retries),
						baseDelayMs: 400,
						maxDelayMs: 5_000,
					},
					rewriteTarballHost: config.rewriteTarballHost,
					skipPreflight: !transport.canProbeRoot,
					transportFailureVisibility: transport.failureVisibility,
				}).pipe(
					Layer.provide(
						transport.layerFor({ requestTimeoutMs: config.timeout, tls: loaded.tls }),
					),
				),
			};
		}),
});
