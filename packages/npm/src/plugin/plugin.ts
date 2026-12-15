import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { StandardSchemaV1 } from "effect/StandardSchema";

import { Progress } from "@packall/core";
import { Plugin, Setting, Transport } from "@packall/plugin";
import manifest from "../../package.json" with { type: "json" };
import { NpmEcosystem } from "../ecosystem.js";
import { Npmrc } from "../npmrc/service.js";
import type { RegistryEntry } from "../registries.js";
import { parseRegistryEntry } from "../registries.js";
import { make } from "../registry.js";
import { defaultRetryPolicy } from "../retry.js";

const registryEntrySchema: StandardSchemaV1<string, RegistryEntry> = {
	"~standard": {
		version: 1,
		vendor: "@packall/npm",
		validate: (value) => {
			if (typeof value !== "string") {
				return { issues: [{ message: "Expected a registry entry" }] };
			}
			const parsed = parseRegistryEntry(value);
			return Result.isSuccess(parsed)
				? { value: parsed.success }
				: {
						issues: [
							{
								message: "Expected an http or https URL, @scope=<url>, or *=<url>",
							},
						],
					};
		},
	},
};

const nonEmptyPathSchema: StandardSchemaV1<string, string> = {
	"~standard": {
		version: 1,
		vendor: "@packall/npm",
		validate: (value) =>
			typeof value === "string" && value.trim().length > 0
				? { value }
				: { issues: [{ message: "Expected a non-empty .npmrc path" }] },
	},
};

/**
 * Scoped settings for the npm engine plugin. Spread into another plugin's
 * settings to reuse or override individual fields.
 * @since next
 */
export const npmSettings = {
	optional: Setting.Boolean.pipe(
		Setting.withDefault(true),
		Setting.withDescription(
			"Follow optionalDependencies, including platform-specific native binaries",
		),
	),
	peer: Setting.Boolean.pipe(
		Setting.withDefault(true),
		Setting.withDescription("Follow non-optional peerDependencies"),
	),
	registries: Setting.Array(Setting.String.pipe(Setting.withSchema(registryEntrySchema))).pipe(
		Setting.withDefault([]),
		Setting.withDescription(
			"A URL replaces the default registry but keeps .npmrc scope mappings. @scope=<url> takes priority for one scope. *=<url> or all=<url> replaces all .npmrc registries",
		),
	),
	npmrc: Setting.String.pipe(
		Setting.path,
		Setting.withSchema(nonEmptyPathSchema),
		Setting.withDescription("Explicit .npmrc path to read registries and credentials from"),
	),
	rewriteTarballHost: Setting.Boolean.pipe(
		Setting.withDefault(false),
		Setting.withDescription(
			"Fetch tarballs from the registry that answered for the package rather than the URL it returned",
		),
	),
} satisfies Setting.Fields;

/**
 * npm as a browser-safe `@packall/plugin` engine plugin.
 *
 * Requires `Transport`, `Npmrc`, `FileSystem`, `Path` and `Scope` from the
 * host when opening a registry.
 * @since next
 */
export const npmPlugin = Plugin.make({
	display: Plugin.parseDisplay(manifest.packall.display),
	id: NpmEcosystem.id,
	version: manifest.version,
	description: "Bundle npm packages from npm-compatible registries",
	documentation: manifest.documentation,
	examples: ["lodash", "react@18.2.0", "@babel/core@^7", "typescript@next"],
	harness: ["prod", "platforms", "requestTimeoutMs", "retries", "registryFallback"],
	settings: npmSettings,
	rules: ({ harness, settings }) =>
		new NpmEcosystem({
			optional: settings.optional,
			peer: settings.peer,
			dev: !harness.prod,
			platforms: harness.platforms,
		}),
	registry: ({ harness, settings }) =>
		Effect.gen(function* () {
			const transport = yield* Transport;
			const npmrc = yield* Npmrc;
			const loaded = yield* npmrc.load(settings.npmrc);
			const progress = yield* Effect.serviceOption(Progress);
			if (Option.isSome(progress)) {
				for (const message of loaded.warnings) {
					yield* progress.value.emit({ _tag: "Warning", message });
				}
			}
			const built = yield* Layer.build(
				transport.layerFor({
					requestTimeoutMs: harness.requestTimeoutMs,
					tls: loaded.tls,
				}),
			);
			const client = Context.get(built, HttpClient.HttpClient);
			return yield* make({
				registries: settings.registries,
				npmrc: loaded.config,
				requestTimeoutMs: harness.requestTimeoutMs,
				retry: { ...defaultRetryPolicy, maxRetries: harness.retries },
				rewriteTarballHost: settings.rewriteTarballHost,
				skipPreflight: !transport.canProbeRoot,
				probeSizes: transport.readsEveryHeader,
				transportFailureVisibility: transport.failureVisibility,
			}).pipe(Effect.provideService(HttpClient.HttpClient, client));
		}),
});
