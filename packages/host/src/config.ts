import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { DEFAULT_PREFLIGHT_TIMEOUT } from "@packall/core";
import { Plugin, Setting } from "@packall/plugin";
import { ConfigError, requestOptionError, discoverTargets, readJsonFile } from "./config-files.js";
import type { ConfigIssue, ConfigRequest, FileTarget } from "./config-files.js";
import { redactDiagnostic } from "./events.js";
import { MAX_TIMEOUT_MS } from "./limits.js";
import type { Registration } from "./routing.js";

const namePart = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";
const experimentalSelectorPattern = new RegExp(
	`^(?:\\*|${namePart}(?::(?:\\*|${namePart}))?)$`,
	"u",
);

const ExperimentalPolicySchema = Schema.Literals(["warn", "deny"]);
const ExperimentalSelectorSchema = Schema.String.check(
	Schema.isPattern(experimentalSelectorPattern),
);
const PositiveTimeoutSchema = Schema.Int.check(
	Schema.isGreaterThanOrEqualTo(1),
	Schema.isLessThanOrEqualTo(MAX_TIMEOUT_MS),
);

/** The winning origin of a resolved setting value.
 * @since next
 */
export type ConfigOrigin =
	| { readonly kind: "default" }
	| { readonly kind: "user"; readonly path: string }
	| { readonly kind: "project"; readonly path: string }
	| { readonly kind: "explicit"; readonly path: string }
	| { readonly kind: "cli" };

/** One configuration file loaded during resolution.
 * @since next
 */
export type ConfigLayer = {
	readonly kind: "user" | "project" | "explicit";
	readonly path: string;
	readonly schema?: string | undefined;
	readonly harness: Readonly<Record<string, unknown>>;
	readonly plugins: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
};

/** The core harness settings every host registers.
 * @since next
 */
export type CoreHarnessConfig = {
	readonly prod: boolean;
	readonly platform: readonly string[];
	readonly requestTimeoutMs: number;
	readonly retries: number;
	readonly registryFallback: boolean;
	readonly experimentalPolicy: "warn" | "deny";
	readonly experimental: readonly string[];
};

/** Effective serialized configuration with per-setting source tracking.
 * @since next
 */
export type ResolvedConfig = {
	readonly harness: CoreHarnessConfig & Readonly<Record<string, unknown>>;
	readonly plugins: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
	readonly sources: {
		readonly harness: Readonly<Record<string, ConfigOrigin>>;
		readonly plugins: Readonly<Record<string, Readonly<Record<string, ConfigOrigin>>>>;
	};
	readonly layers: readonly ConfigLayer[];
	readonly schema?: string | undefined;
};

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

export function harnessSettingsOf(
	defaultPolicy: "warn" | "deny",
	extra?: Setting.Fields,
): Setting.Fields {
	const core = {
		prod: Setting.Boolean.pipe(
			Setting.withDefault(false),
			Setting.withDescription("Leave out development dependencies where supported."),
		),
		platform: Setting.Array(Setting.String).pipe(
			Setting.withDefault([]),
			Setting.withDescription("Target platforms for the bundle."),
		),
		requestTimeoutMs: Setting.Int.pipe(
			Setting.withSchema(PositiveTimeoutSchema),
			Setting.withDefault(DEFAULT_PREFLIGHT_TIMEOUT),
			Setting.withDescription("Request timeout in milliseconds."),
		),
		retries: Setting.NonNegativeInt.pipe(
			Setting.withDefault(3),
			Setting.withDescription("Retries after a transient failure."),
		),
		registryFallback: Setting.Boolean.pipe(
			Setting.withDefault(false),
			Setting.withDescription("Try the next registry when one does not know a package."),
		),
		experimentalPolicy: Setting.String.pipe(
			Setting.withSchema(ExperimentalPolicySchema),
			Setting.withDefault(defaultPolicy),
			Setting.withDescription("How to handle unapproved experimental features."),
		),
		experimental: Setting.Array(
			Setting.String.pipe(Setting.withSchema(ExperimentalSelectorSchema)),
		).pipe(
			Setting.withDefault([]),
			Setting.withDescription(
				"Approve exact experimental features, * or <registration>:*. Wildcards also approve future features in scope. Approval never activates a feature.",
			),
		),
	} satisfies Setting.Fields;

	if (extra === undefined) return Object.freeze(core);
	if (!isPlainRecord(extra)) throw new TypeError("Expected a record of host settings");
	const snapshot = Plugin.snapshotSettings(extra);
	for (const name of Object.keys(snapshot)) {
		if (name === "$schema" || name === "plugins" || Object.hasOwn(core, name)) {
			throw new TypeError(`Host setting "${name}" is reserved`);
		}
	}
	const combined = { ...core, ...snapshot };
	Effect.runSync(Setting.describe(combined));
	return Object.freeze(combined);
}

type Input = Schema.ConstraintCodec<unknown, unknown, never, unknown>;

function settingsSchema(fields: Record<string, Input>) {
	const names = Object.keys(fields);
	if (names.length === 0) return Schema.Record(Schema.String, Schema.Never);
	const struct = Schema.Struct(
		Object.fromEntries(
			Object.entries(fields).map(([name, schema]) => [
				name,
				// The union handles absence before a codec can apply a missing-key default.
				Schema.optionalKey(Schema.Union([schema])),
			]),
		),
	);
	if (!names.some((name) => Object.hasOwn(Object.prototype, name))) return struct;
	// Struct reads inherited fields. A missing JSON key like "constructor" must stay absent.
	return Schema.declare(isPlainRecord, {
		toCodecJson: () =>
			Schema.link<Readonly<Record<string, unknown>>>()(
				struct,
				SchemaTransformation.passthrough(),
			),
	}).pipe(
		Schema.decodeTo(struct, {
			decode: SchemaGetter.transform((record) => Object.assign(Object.create(null), record)),
			encode: SchemaGetter.passthrough(),
		}),
	);
}

// Runtime validation and editor projection share the file layout and registration names.
export function configShape<A>(
	harnessSettings: Setting.Fields,
	registrations: readonly Registration[],
	reference: A,
	input: (field: Setting.Field) => A,
	group: (fields: Record<string, A>, description?: string) => A,
) {
	const inputs = (settings: Setting.Fields) =>
		Object.fromEntries(Object.entries(settings).map(([name, field]) => [name, input(field)]));
	const plugins = Object.fromEntries(
		registrations.map(({ name, plugin }) => [
			name,
			group(inputs(plugin.settings), plugin.metadata.description),
		]),
	);
	return group({
		$schema: reference,
		...inputs(harnessSettings),
		plugins: group(plugins, "Settings by registration name."),
	});
}

export function composeConfigSchema(
	harnessSettings: Setting.Fields,
	registrations: readonly Registration[],
) {
	return configShape<Input>(
		harnessSettings,
		registrations,
		Schema.String,
		Setting.inputSchema,
		settingsSchema,
	);
}

const makeIssue = (
	source: ConfigIssue["source"],
	filePath: string | undefined,
	path: ReadonlyArray<PropertyKey>,
	message: string,
): ConfigIssue => ({
	source,
	...(filePath === undefined ? {} : { filePath }),
	path: path.map((key) => (typeof key === "number" ? key : redactDiagnostic(String(key), "key"))),
	message,
});

const validateFieldValue = (
	field: Setting.Field,
	value: unknown,
	basePath: ReadonlyArray<PropertyKey>,
	source: ConfigIssue["source"],
	filePath: string | undefined,
): Effect.Effect<ReadonlyArray<ConfigIssue>> =>
	Effect.map(Setting.validateInput(field, value), (issues) =>
		issues.map((issue) =>
			makeIssue(
				source,
				filePath,
				[...basePath, ...issue.path],
				redactDiagnostic(issue.message),
			),
		),
	);

function copySerialized(value: unknown): unknown {
	return Array.isArray(value) ? Object.freeze(Array.from(value)) : value;
}

function resolveFieldValue(
	field: Setting.Field,
	value: unknown,
	baseDir: string,
	pathService: Path.Path,
): unknown {
	if (field.path !== true) return copySerialized(value);
	const resolve = (entry: unknown) =>
		typeof entry === "string" && entry.trim().length > 0
			? pathService.resolve(baseDir, entry)
			: entry;
	return Array.isArray(value) ? Object.freeze(value.map(resolve)) : resolve(value);
}

function formatFieldPath(segments: ReadonlyArray<PropertyKey>): string {
	let text = "";
	for (const key of segments) {
		if (typeof key === "number") text += `[${key}]`;
		else if (/^[a-zA-Z_$][\w$-]*$/.test(String(key))) text += (text ? "." : "") + String(key);
		else text += "[" + JSON.stringify(String(key)) + "]";
	}
	return text === "" ? "(root)" : text;
}

function formatValidationMessage(issues: ReadonlyArray<ConfigIssue>): string {
	return [
		"Invalid configuration",
		...issues.map((issue) => {
			const origin =
				issue.filePath === undefined ? issue.source : `${issue.source} (${issue.filePath})`;
			return `  [${origin}] ${formatFieldPath(issue.path)}: ${issue.message}`.replaceAll(
				/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu,
				(c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
			);
		}),
	].join("\n");
}

type ValidatedLayer = {
	readonly source: ConfigIssue["source"];
	readonly filePath?: string | undefined;
	readonly schema?: string | undefined;
	readonly harness: Readonly<Record<string, unknown>>;
	readonly plugins: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
	readonly issues: readonly ConfigIssue[];
};

const defaultOrigin: ConfigOrigin = Object.freeze({ kind: "default" });
const cliOrigin: ConfigOrigin = Object.freeze({ kind: "cli" });

type LayerContext = {
	readonly source: ConfigIssue["source"];
	readonly filePath: string | undefined;
	readonly isCli: boolean;
	readonly baseDir: string;
	readonly pathService: Path.Path;
};

const topLevelNonSettings: ReadonlySet<string> = new Set(["$schema", "plugins"]);

const validateSettingsRecord = (
	declared: Setting.Fields,
	raw: Readonly<Record<string, unknown>>,
	prefix: ReadonlyArray<PropertyKey>,
	ctx: LayerContext,
	issues: ConfigIssue[],
	skip?: ReadonlySet<string>,
): Effect.Effect<Record<string, unknown>> =>
	Effect.gen(function* () {
		const valid: Record<string, unknown> = Object.create(null);
		for (const name of Object.keys(raw)) {
			if (skip?.has(name)) continue;
			const field = Object.hasOwn(declared, name) ? declared[name] : undefined;
			if (field === undefined) {
				issues.push(
					makeIssue(ctx.source, ctx.filePath, [...prefix, name], "Unknown setting"),
				);
				continue;
			}
			const input = raw[name];
			if (ctx.isCli && input === undefined) continue;
			const value = resolveFieldValue(field, input, ctx.baseDir, ctx.pathService);
			const fieldIssues = yield* validateFieldValue(
				field,
				value,
				[...prefix, name],
				ctx.source,
				ctx.filePath,
			);
			if (fieldIssues.length > 0) issues.push(...fieldIssues);
			else valid[name] = value;
		}
		return valid;
	});

const validateTopLevel = (
	harnessSettings: Setting.Fields,
	raw: Readonly<Record<string, unknown>>,
	ctx: LayerContext,
	issues: ConfigIssue[],
): Effect.Effect<{
	readonly harness: Record<string, unknown>;
	readonly schema: string | undefined;
}> =>
	Effect.gen(function* () {
		let schemaUri: string | undefined;
		if (Object.hasOwn(raw, "$schema")) {
			const value = raw["$schema"];
			if (ctx.isCli) {
				issues.push(makeIssue(ctx.source, ctx.filePath, ["$schema"], "Unknown setting"));
			} else if (typeof value !== "string") {
				issues.push(makeIssue(ctx.source, ctx.filePath, ["$schema"], "Expected a string"));
			} else {
				schemaUri = value;
			}
		}
		const harness = yield* validateSettingsRecord(
			harnessSettings,
			raw,
			[],
			ctx,
			issues,
			topLevelNonSettings,
		);
		return { harness, schema: schemaUri };
	});

const validateOnePlugin = (
	pluginName: string,
	rawPluginSettings: unknown,
	registrationsByName: ReadonlyMap<string, Registration>,
	aliasesToCanonical: ReadonlyMap<string, string>,
	ctx: LayerContext,
	issues: ConfigIssue[],
): Effect.Effect<Record<string, unknown> | undefined> =>
	Effect.gen(function* () {
		const registration = registrationsByName.get(pluginName);
		if (registration === undefined) {
			const canonical = aliasesToCanonical.get(pluginName);
			const displayName = JSON.stringify(redactDiagnostic(pluginName, "key"));
			issues.push(
				makeIssue(
					ctx.source,
					ctx.filePath,
					["plugins", pluginName],
					canonical === undefined
						? `Unknown plugin ${displayName}`
						: `Unknown plugin ${displayName} (use ${JSON.stringify(canonical)})`,
				),
			);
			return undefined;
		}
		if (ctx.isCli && rawPluginSettings === undefined) return undefined;
		if (!isPlainRecord(rawPluginSettings)) {
			issues.push(
				makeIssue(
					ctx.source,
					ctx.filePath,
					["plugins", pluginName],
					"Expected an object of settings",
				),
			);
			return undefined;
		}
		return yield* validateSettingsRecord(
			registration.plugin.settings,
			rawPluginSettings,
			["plugins", pluginName],
			ctx,
			issues,
		);
	});

const validatePluginsSection = (
	rawPlugins: unknown,
	registrationsByName: ReadonlyMap<string, Registration>,
	aliasesToCanonical: ReadonlyMap<string, string>,
	ctx: LayerContext,
	issues: ConfigIssue[],
): Effect.Effect<Record<string, Record<string, unknown>>> =>
	Effect.gen(function* () {
		const plugins: Record<string, Record<string, unknown>> = Object.create(null);
		if (ctx.isCli && rawPlugins === undefined) return plugins;
		if (!isPlainRecord(rawPlugins)) {
			issues.push(
				makeIssue(
					ctx.source,
					ctx.filePath,
					["plugins"],
					"Expected an object of plugin settings",
				),
			);
			return plugins;
		}
		for (const pluginName of Object.keys(rawPlugins)) {
			const validated = yield* validateOnePlugin(
				pluginName,
				rawPlugins[pluginName],
				registrationsByName,
				aliasesToCanonical,
				ctx,
				issues,
			);
			if (validated !== undefined) plugins[pluginName] = validated;
		}
		return plugins;
	});

export function validationErrorFor(issues: readonly ConfigIssue[]): ConfigError {
	const first = issues[0];
	const singleOrigin =
		first !== undefined &&
		issues.every((issue) => issue.source === first.source && issue.filePath === first.filePath);
	return new ConfigError({
		code: "validation",
		message: formatValidationMessage(issues),
		...(singleOrigin
			? {
					source: first.source,
					...(first.filePath === undefined ? {} : { filePath: first.filePath }),
				}
			: {}),
		issues: Object.freeze(issues),
	});
}

type Scope = {
	readonly values: Record<string, unknown>;
	readonly sources: Record<string, ConfigOrigin>;
};

function scope(): Scope {
	return { values: Object.create(null), sources: Object.create(null) };
}

function applyFields(
	target: Scope,
	values: Readonly<Record<string, unknown>>,
	origin: ConfigOrigin,
) {
	for (const [name, value] of Object.entries(values)) {
		target.values[name] = value;
		target.sources[name] = origin;
	}
}

function mergeValidatedLayers(
	harnessSettings: Setting.Fields,
	registrations: readonly Registration[],
	validatedFiles: ReadonlyArray<FileTarget & { readonly validated: ValidatedLayer }>,
	validatedCli: ValidatedLayer | undefined,
	cwd: string,
	pathService: Path.Path,
) {
	return Effect.gen(function* () {
		const harness = scope();
		const scopes = new Map(registrations.map(({ name }) => [name, scope()]));
		const layers: ConfigLayer[] = [];
		let schemaUri: string | undefined;
		function applyLayer(layer: ValidatedLayer, origin: ConfigOrigin) {
			applyFields(harness, layer.harness, origin);
			for (const [name, values] of Object.entries(layer.plugins)) {
				const target = scopes.get(name);
				if (target) applyFields(target, values, origin);
				Object.freeze(values);
			}
		}
		for (const { kind, path, validated } of validatedFiles) {
			applyLayer(validated, Object.freeze({ kind, path }));
			if (validated.schema !== undefined) schemaUri = validated.schema;
			layers.push(
				Object.freeze({
					kind,
					path,
					...(validated.schema === undefined ? {} : { schema: validated.schema }),
					harness: Object.freeze(validated.harness),
					plugins: Object.freeze(validated.plugins),
				}),
			);
		}
		if (validatedCli) applyLayer(validatedCli, cliOrigin);

		const issues: ConfigIssue[] = [];
		const fillDefaults = (target: Scope, fields: Setting.Fields, prefix: string[]) =>
			Effect.gen(function* () {
				for (const [name, field] of Object.entries(fields)) {
					if (field.fallback === undefined || Object.hasOwn(target.values, name))
						continue;
					const value = resolveFieldValue(field, field.fallback, cwd, pathService);
					issues.push(
						...(yield* validateFieldValue(
							field,
							value,
							[...prefix, name],
							"default",
							undefined,
						)),
					);
					if (field.secret) continue;
					target.values[name] = value;
					target.sources[name] = defaultOrigin;
				}
			});
		yield* fillDefaults(harness, harnessSettings, []);
		const plugins: Record<string, Readonly<Record<string, unknown>>> = Object.create(null);
		const pluginSources: Record<string, Readonly<Record<string, ConfigOrigin>>> = Object.create(
			null,
		);
		for (const { name, plugin } of registrations) {
			const target = scopes.get(name);
			if (!target) continue;
			yield* fillDefaults(target, plugin.settings, ["plugins", name]);
			plugins[name] = Object.freeze(target.values);
			pluginSources[name] = Object.freeze(target.sources);
		}
		if (issues.length > 0) return yield* Effect.fail(validationErrorFor(issues));
		return Object.freeze({
			// oxlint-disable-next-line typescript/consistent-type-assertions -- Core fields all have validated defaults, which TypeScript cannot track through dynamic keys.
			harness: Object.freeze(harness.values) as ResolvedConfig["harness"],
			plugins: Object.freeze(plugins),
			sources: Object.freeze({
				harness: Object.freeze(harness.sources),
				plugins: Object.freeze(pluginSources),
			}),
			layers: Object.freeze(layers),
			...(schemaUri === undefined ? {} : { schema: schemaUri }),
		});
	});
}

export function configResolver(
	harnessSettings: Setting.Fields,
	registrations: readonly Registration[],
) {
	const registrationsByName = new Map<string, Registration>();
	const aliasesToCanonical = new Map<string, string>();
	for (const registration of registrations) {
		registrationsByName.set(registration.name, registration);
		for (const alias of registration.aliases) {
			aliasesToCanonical.set(alias, registration.name);
		}
	}

	const validateLayer = (
		raw: unknown,
		source: ConfigIssue["source"],
		filePath: string | undefined,
		baseDir: string,
		pathService: Path.Path,
	): Effect.Effect<ValidatedLayer> =>
		Effect.gen(function* () {
			const ctx: LayerContext = {
				source,
				filePath,
				isCli: source === "cli",
				baseDir,
				pathService,
			};
			const issues: ConfigIssue[] = [];
			if (!isPlainRecord(raw)) {
				issues.push(
					makeIssue(
						source,
						filePath,
						[],
						ctx.isCli
							? "Expected an object of configuration overrides"
							: "Expected a JSON object",
					),
				);
				return { source, filePath, harness: {}, plugins: {}, issues };
			}
			const { harness, schema } = yield* validateTopLevel(harnessSettings, raw, ctx, issues);
			const plugins: Record<string, Record<string, unknown>> = Object.hasOwn(raw, "plugins")
				? yield* validatePluginsSection(
						raw["plugins"],
						registrationsByName,
						aliasesToCanonical,
						ctx,
						issues,
					)
				: Object.create(null);
			return { source, filePath, schema, harness, plugins, issues };
		});

	return (
		request: ConfigRequest,
	): Effect.Effect<ResolvedConfig, ConfigError, FileSystem.FileSystem | Path.Path> =>
		Effect.gen(function* () {
			const optionError = requestOptionError(request);
			if (optionError !== undefined) return yield* Effect.fail(optionError);

			const fs = yield* FileSystem.FileSystem;
			const pathService = yield* Path.Path;
			const cwd = pathService.resolve(request.cwd);
			const targets = yield* discoverTargets(request, cwd, fs, pathService);

			const validatedFiles: Array<FileTarget & { readonly validated: ValidatedLayer }> = [];
			const allIssues: ConfigIssue[] = [];
			for (const target of targets) {
				const parsed = yield* readJsonFile(target.kind, target.path, fs);
				const validated = yield* validateLayer(
					parsed,
					target.kind,
					target.path,
					pathService.dirname(target.path),
					pathService,
				);
				allIssues.push(...validated.issues);
				validatedFiles.push({ ...target, validated });
			}

			const validatedCli =
				request.cli === undefined
					? undefined
					: yield* validateLayer(request.cli, "cli", undefined, cwd, pathService);
			if (validatedCli !== undefined) allIssues.push(...validatedCli.issues);
			if (allIssues.length > 0) return yield* Effect.fail(validationErrorFor(allIssues));

			return yield* mergeValidatedLayers(
				harnessSettings,
				registrations,
				validatedFiles,
				validatedCli,
				cwd,
				pathService,
			);
		});
}
