import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import {
	definePlugin,
	FlagGroup,
	InputError,
	redactCredentials,
	USER_AGENT,
} from "@packall/cli-core";
import { Transport } from "@packall/plugin";
import { NpmEcosystem } from "../ecosystem.js";
import { LockfileFormat } from "../enums/lockfile-format.js";
import { Npmrc } from "../npmrc/service.js";
import type { RegistryEntry, UnaskedEntry } from "../registries.js";
import { formatRegistryEntry, parseRegistryEntry, unaskedEntries } from "../registries.js";
import { layer } from "../registry.js";
import { defaultRetryPolicy } from "../retry.js";
import { preflightTimeoutFor } from "../timeouts.js";

const { id } = NpmEcosystem;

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
	// The second sentence is not pedantry: `npm run packall` exports
	// `npm_config_registry`, so a run from inside a package script silently uses
	// the package manager's registry rather than the file named right here. That
	// surfaces as "not found on registry.npmjs.org" with a correct-looking
	// .npmrc, and it is worth a line of `--help` to save the investigation.
	npmrc: {
		name: "npmrc",
		metavar: "PATH",
		description:
			"Explicit .npmrc to read registries and credentials from. npm_config_registry in the environment still outranks its registry= line",
		group: FlagGroup.Registry,
		type: { _tag: "File", mustExist: true },
		ecosystem: id,
	},
	rewriteTarballHost: {
		name: "rewrite-tarball-host",
		description:
			"Fetch tarballs from the registry that answered for the package rather than the URL it returned",
		group: FlagGroup.Registry,
		type: { _tag: "Boolean", default: false },
		ecosystem: id,
	},
} as const;

/**
 * Reads npm's `--registry` values, and fails naming every one that is not a
 * URL, `@scope=<url>` or a catch-all.
 */
const parseRegistries = (
	values: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<RegistryEntry>, InputError> => {
	const entries: Array<RegistryEntry> = [];
	const invalid: Array<string> = [];
	for (const value of values) {
		const parsed = parseRegistryEntry(value);
		if (Result.isSuccess(parsed)) {
			entries.push(parsed.success);
			continue;
		}
		// Listed without any credentials it holds, which the terminal must never show.
		// The reason quotes the value JSON-escaped, so each quote is read back
		// before it is redacted.
		const reason = parsed.failure.replaceAll(/"(?:[^"\\]|\\.)*"/g, (quoted) =>
			JSON.stringify(redactCredentials(String(JSON.parse(quoted)))),
		);
		invalid.push(`    ${redactCredentials(value)}: ${reason}`);
	}

	return invalid.length === 0
		? Effect.succeed(entries)
		: Effect.fail(
				new InputError(
					`Unrecognised --registry value(s) for ${id}:\n${invalid.join("\n")}\n` +
						"  Expected a URL, @scope=<url> for one scope, or *=<url> for every other package.\n" +
						`  e.g. https://mirror.example · ${id}:@acme=https://npm.acme.example · ${id}:all=https://mirror.example`,
				),
			);
};

const unaskedWarning = ({ entry, behind }: UnaskedEntry): string => {
	const written = `--registry ${redactCredentials(formatRegistryEntry(entry))} is never asked`;

	return entry._tag === "Default" && behind._tag === "CatchAll"
		? `${written}: ${redactCredentials(formatRegistryEntry(behind))} replaces the default registry.`
		: `${written}: ${redactCredentials(behind.url)} is ahead of it. ` +
				`Pass --registry-fallback to ask it for a package the first does not know.`;
};

/**
 * npm, as a command takes it: the rules of `NpmEcosystem`, the registry
 * backend `layer` builds, the flags `--optional`, `--peer`, `--npmrc` and
 * `--rewrite-tarball-host`, and what a command's help says about npm.
 *
 * The host supplies `Npmrc`, which finds the `.npmrc` in force, and
 * `Transport`, which opens the connection that configuration describes.
 */
export const npmPlugin = definePlugin({
	id,
	descriptors: npmDescriptors,
	help: {
		name: id,
		command: "npmb",
		specs: ["lodash", "react@18.2.0", "@babel/core@^7", "typescript@next"],
		package: "react",
		registry:
			"For npm, use @scope=URL first for that scope, or *=URL or all=URL to replace the registries in your .npmrc.",
		manifest: "package.json",
		lockfileFormats: Object.values(LockfileFormat),
		prod: "skip devDependencies",
	},
	ecosystem: ({ config, flags, platforms }) =>
		new NpmEcosystem({
			optional: flags.optional,
			peer: flags.peer,
			dev: !config.prod,
			platforms,
		}),
	preflightTimeoutMs: (requestTimeoutMs) => preflightTimeoutFor({}, requestTimeoutMs),
	backend: ({ config, flags, registries }) =>
		Effect.gen(function* () {
			const entries = yield* parseRegistries(registries);
			const transport = yield* Transport;
			const npmrc = yield* Npmrc;
			const loaded = yield* npmrc.load(Option.getOrUndefined(flags.npmrc));

			return {
				warnings: [
					...loaded.warnings,
					...unaskedEntries(entries, config.registryFallback).map(unaskedWarning),
				],
				layer: layer({
					registries: entries,
					npmrc: loaded.config,
					requestTimeoutMs: config.timeout,
					retry: { ...defaultRetryPolicy, maxRetries: config.retries },
					headers: { "user-agent": USER_AGENT },
					rewriteTarballHost: flags.rewriteTarballHost,
					skipPreflight: !transport.canProbeRoot,
					probeSizes: transport.readsEveryHeader,
					transportFailureVisibility: transport.failureVisibility,
				}).pipe(
					Layer.provide(
						transport.layerFor({ requestTimeoutMs: config.timeout, tls: loaded.tls }),
					),
				),
			};
		}),
});
