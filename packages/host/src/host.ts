import * as Predicate from "effect/Predicate";
import type { IsUnion } from "effect/Types";

import { Plugin } from "@packall/plugin";
import type { Setting } from "@packall/plugin";
import { configSchema } from "./config-schema.js";
import { composeConfigSchema, configResolver, harnessSettingsOf } from "./config.js";
import { execution } from "./execution.js";
import type { BundleRequest } from "./execution.js";
import { inspection } from "./inspection.js";
import type { InspectionRequest } from "./routing.js";
export { ConfigError } from "./config-files.js";
export type {
	ConfigIssue,
	ConfigOverrides,
	ConfigRequest,
	ConfigSourceKind,
} from "./config-files.js";
export type { ConfigLayer, ConfigOrigin, CoreHarnessConfig, ResolvedConfig } from "./config.js";
export { BundleError } from "./events.js";
export type { BundleEvent, BundleReport } from "./events.js";
export type { BundleRequest } from "./execution.js";

export type { Inspection } from "./inspection.js";
export type { InspectionRequest } from "./routing.js";

type Policy = "warn" | "deny";

/** @since next */
export type Options = {
	readonly aliases?: readonly string[];
	readonly experimental?: boolean;
};

/**
 * Names and aliases belong to the host. They may differ from the implementation ID.
 * @since next
 */
export type Entry = readonly [name: string, plugin: Plugin.Any, options?: Options];

/**
 * Only a canonical registration name can be overridden.
 * @since next
 */
export type Override = readonly [name: string, plugin: Plugin.Any];

type Registration<Name extends string, P extends Plugin.Any> = {
	readonly name: Name;
	readonly aliases: readonly string[];
	readonly experimental: boolean;
	readonly plugin: P;
};

// A literal key requires a property. A template like `py-${string}` only
// creates an index signature, even when it absorbs another name in a union.
type SingleName<Name extends string> =
	{} extends Record<Name, unknown> ? false : IsUnion<Name> extends false ? true : false;

type Active<E extends Entry, Overrides extends readonly Override[]> = Overrides extends readonly [
	infer First extends Override,
	...infer Rest extends readonly Override[],
]
	? [E[0] & First[0]] extends [never]
		? Active<E, Rest>
		: SingleName<E[0] | First[0]> extends true
			? First[1]
			: First[1] | Active<E, Rest>
	: E[1] | Overrides[number][1];

type OverridesOf<C extends Config> = C extends {
	readonly overrides: infer O extends readonly Override[];
}
	? O
	: [] | ("overrides" extends keyof C ? NonNullable<C["overrides"]> : never);

type Registered<Entries extends readonly Entry[], Overrides extends readonly Override[]> = {
	readonly [K in keyof Entries]: Registration<Entries[K][0], Active<Entries[K], Overrides>>;
};

/**
 * Includes all active plugins, even those a particular request may leave unused.
 * @since next
 */
export type Requirements<
	H extends { readonly registrations: readonly Registration<string, Plugin.Any>[] },
> = Plugin.Requirements<H["registrations"][number]["plugin"]>;

/** @since next */
export type Config = {
	readonly plugins: readonly Entry[];
	readonly default: string;
	readonly overrides?: readonly Override[];
	/** Producer recorded in the bundle. Defaults to `packall`.
	 * @since next
	 */
	readonly toolName?: string | undefined;
	readonly toolVersion: string;
	readonly experimentalPolicy?: Policy;
	/** Local feature IDs. Declaring any reserves the host namespace for approvals. */
	readonly experimentalFeatures?: readonly string[];
	/** Additional harness-level settings composed alongside the built-in harness fields. */
	readonly settings?: Setting.Fields;
};

function claim(names: Set<string>, name: string) {
	Plugin.validateId(name, "registration name or alias");
	if (names.has(name)) throw new TypeError(`Duplicate registration name or alias "${name}"`);
	names.add(name);
}

function validateEntry(entry: Entry, override: boolean) {
	if (!Array.isArray(entry) || entry.length < 2 || entry.length > (override ? 2 : 3)) {
		throw new TypeError(
			override ? "Expected an override [name, plugin]" : "Expected [name, plugin, options?]",
		);
	}
	const [name, plugin] = entry;
	Plugin.validateId(name, override ? "override target" : "registration name");
	if (!Plugin.isPlugin(plugin))
		throw new TypeError(`Expected a plugin from Plugin.make for "${name}"`);
}

function registrationOptions(name: string, options: Options) {
	if (
		!Predicate.isObject(options) ||
		Object.prototype.toString.call(options) !== "[object Object]" ||
		Reflect.ownKeys(options).some((key) => key !== "aliases" && key !== "experimental")
	) {
		throw new TypeError(`Invalid registration options for "${name}"`);
	}
	const { aliases = [], experimental = false } = options;
	if (!Array.isArray(aliases) || typeof experimental !== "boolean") {
		throw new TypeError(
			`Expected a list of aliases and a boolean experimental flag for "${name}"`,
		);
	}
	return { aliases: Object.freeze([...aliases]), experimental };
}

function registrationsOf(entries: readonly Entry[]) {
	if (!Array.isArray(entries)) throw new TypeError("Expected a list of plugins");
	const names = new Set<string>();
	const table = new Map<string, Registration<string, Plugin.Any>>();
	for (const entry of entries) {
		validateEntry(entry, false);
		const [name, plugin, options = {}] = entry;
		claim(names, name);
		const registration = registrationOptions(name, options);
		for (const alias of registration.aliases) claim(names, alias);
		table.set(name, { name, plugin, ...registration });
	}
	return table;
}

function applyOverrides(table: ReturnType<typeof registrationsOf>, overrides: readonly Override[]) {
	if (!Array.isArray(overrides)) throw new TypeError("Expected a list of overrides");
	const seen = new Set<string>();
	for (const entry of overrides) {
		validateEntry(entry, true);
		const [name, plugin] = entry;
		const base = table.get(name);
		if (!base) throw new TypeError(`Cannot override unknown registration "${name}"`);
		if (seen.has(name)) throw new TypeError(`Duplicate override for "${name}"`);
		seen.add(name);
		table.set(name, { ...base, plugin });
	}
}

function hostFeaturesOf(features: readonly string[] = []) {
	if (!Array.isArray(features)) throw new TypeError("Expected a list of host features");
	const ids = new Set<string>();
	for (const id of features) {
		Plugin.validateId(id, "host feature");
		if (ids.has(id)) throw new TypeError(`Duplicate host feature "${id}"`);
		ids.add(id);
	}
	return Object.freeze([...ids]);
}

/**
 * Checks every registration before returning a frozen table in declaration order.
 * The default and override targets must be canonical names. An override keeps
 * the registration's aliases and experimental flag. Repeating a name, alias or
 * override throws, even when the two plugins are the same.
 *
 * Use `resolveConfig` for user input. It validates every source, including
 * unknown keys and plugin validators, with redacted, source-specific errors.
 * `configSchema()` returns a draft 2020-12 JSON Schema for a single file.
 * Opaque validators and paths expose their serialized hints. Secret fields
 * are write-only and omit defaults. Generation reads no configuration.
 *
 * Call `inspect` to preview routing and approvals from in-memory data. Even
 * blocked requests return a report. No plugin hooks, validators or I/O run.
 * Run the Effect returned by `bundle` to resolve and write the selected packages.
 * Interrupting that Effect cancels the run and signals active managers.
 *
 * @since next
 */
export function make<const C extends Config>(config: C) {
	if (!Predicate.isObject(config)) throw new TypeError("Expected a host configuration");
	for (const key of Object.keys(config)) {
		if (
			![
				"plugins",
				"default",
				"overrides",
				"toolName",
				"toolVersion",
				"experimentalPolicy",
				"experimentalFeatures",
				"settings",
			].includes(key)
		) {
			throw new TypeError(`Unknown host option "${key}"`);
		}
	}
	const {
		plugins,
		overrides = [],
		toolName = "packall",
		toolVersion,
		experimentalPolicy = "warn",
	} = config;
	const fallback: C["default"] = config.default;
	if (typeof toolName !== "string" || !toolName.trim())
		throw new TypeError("Expected a tool name");
	if (typeof toolVersion !== "string" || !toolVersion.trim())
		throw new TypeError("Expected a tool version");
	if (experimentalPolicy !== "warn" && experimentalPolicy !== "deny") {
		throw new TypeError('Expected experimentalPolicy "warn" or "deny"');
	}
	const table = registrationsOf(plugins);
	Plugin.validateId(fallback, "default registration");
	if (!table.has(fallback)) throw new TypeError(`Unknown default registration "${fallback}"`);
	applyOverrides(table, overrides);
	const registrations = Object.freeze(
		Array.from(table.values(), (registration) => Object.freeze(registration)),
	);
	const experimentalFeatures = hostFeaturesOf(config.experimentalFeatures);
	const harnessSettings = harnessSettingsOf(experimentalPolicy, config.settings);
	const configInputSchema = composeConfigSchema(harnessSettings, registrations);
	const resolveConfig = configResolver(harnessSettings, registrations);
	const evaluate = inspection(registrations, fallback, experimentalFeatures, experimentalPolicy);
	type Services = Plugin.Requirements<Registered<C["plugins"], OverridesOf<C>>[number]["plugin"]>;
	return Object.freeze({
		toolName,
		toolVersion,
		experimentalPolicy,
		experimentalFeatures,
		configInputSchema,
		configSchema: () => configSchema(harnessSettings, registrations),
		default: fallback,
		inspect: (request: InspectionRequest | BundleRequest) => evaluate(request).report,
		resolveConfig,
		bundle: execution<Services>(registrations, evaluate, { toolName, toolVersion }),
		// oxlint-disable-next-line typescript/consistent-type-assertions -- Map preserves the validated entry order and replaces only the named plugins. Without the tuple type callers lose each registration's settings and services.
		registrations: registrations as Registered<C["plugins"], OverridesOf<C>>,
	});
}
