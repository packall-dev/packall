import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { StandardSchemaV1 } from "effect/StandardSchema";

import { DEFAULT_PREFLIGHT_TIMEOUT } from "@packall/core";
import { Setting } from "@packall/plugin";
import type { Registration } from "./routing.js";

const CONFIG_FILE_NAME = "packall.config.json";
const DOT_CONFIG_DIR = ".packall";
const DOT_CONFIG_FILE_NAME = "config.json";
const MAX_ANCESTOR_DEPTH = 256;

const namePart = "[a-z][a-z0-9]*(?:-[a-z0-9]+)*";
const experimentalSelectorPattern = new RegExp(`^(?:\\*|${namePart}(?::(?:\\*|${namePart}))?)$`);

const ExperimentalPolicySchema = Schema.Literals(["warn", "deny"]);
const ExperimentalSelectorSchema = Schema.String.check(
	Schema.isPattern(experimentalSelectorPattern),
);
const PositiveTimeoutSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

const ScalarHintSchema = Schema.Struct({ type: Schema.Literals(["string", "boolean", "integer"]) });
const isValidField = Schema.is(
	Schema.Struct({
		hint: Schema.Union([
			ScalarHintSchema,
			Schema.Struct({ type: Schema.Literal("array"), items: ScalarHintSchema }),
		]),
		secret: Schema.optional(Schema.Boolean),
		path: Schema.optional(Schema.Boolean),
		description: Schema.optional(Schema.String),
	}),
);

const reservedHarnessKeys: ReadonlySet<string> = new Set([
	"$schema",
	"plugins",
	"prod",
	"platform",
	"requestTimeoutMs",
	"retries",
	"registryFallback",
	"experimentalPolicy",
	"experimental",
]);

/** Where a configuration layer or setting value came from.
 * @since next
 */
export type ConfigSourceKind = "default" | "user" | "project" | "explicit" | "cli";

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

/** Explicit serialized overrides supplied by a caller or CLI invocation.
 * @since next
 */
export type ConfigOverrides = {
	readonly [key: string]: unknown;
	readonly plugins?:
		| Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>
		| undefined;
};

/** Inputs for resolving configuration at the host input boundary.
 * @since next
 */
export type ConfigRequest = {
	/** Working directory for project discovery, `--config` resolution, and CLI/default relative paths. */
	readonly cwd: string;
	/** OS user configuration directory (e.g. `~/.config` or `%APPDATA%`) for `<userConfigDir>/packall/packall.config.json`. */
	readonly userConfigDir?: string | undefined;
	/** User home directory for `<homeDir>/.packall/config.json`. */
	readonly homeDir?: string | undefined;
	/** Explicit config file path (`--config PATH`), resolved from `cwd`. Replaces user and project discovery and fails when missing. */
	readonly config?: string | undefined;
	/** Skip user and project discovery (`--no-config`). Cannot be combined with `config`. */
	readonly noConfig?: boolean | undefined;
	/** Explicit CLI overrides (highest precedence). Relative paths resolve from `cwd`. */
	readonly cli?: ConfigOverrides | undefined;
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

/** One validation problem attributed to a configuration source and field.
 * @since next
 */
export type ConfigIssue = {
	readonly source: "user" | "project" | "explicit" | "cli";
	readonly filePath?: string | undefined;
	readonly path: ReadonlyArray<PropertyKey>;
	readonly message: string;
};

/**
 * Failure resolving, reading, parsing or validating configuration at the host input boundary.
 * Secret values and validator diagnostics for secret settings are never included.
 * @since next
 */
export class ConfigError extends Data.TaggedError("ConfigError")<{
	readonly code:
		| "conflicting_options"
		| "invalid_option"
		| "ambiguous_config"
		| "not_found"
		| "read_failed"
		| "parse_error"
		| "validation";
	readonly message: string;
	readonly source?: "user" | "project" | "explicit" | "cli" | undefined;
	readonly filePath?: string | undefined;
	readonly paths?: ReadonlyArray<string> | undefined;
	readonly issues?: ReadonlyArray<ConfigIssue> | undefined;
}> {}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const prototype = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}

function hasValidator(field: Setting.Field): boolean {
	const standard = field.schema?.["~standard"];
	return (
		standard?.version === 1 &&
		typeof standard.vendor === "string" &&
		typeof standard.validate === "function"
	);
}

function snapshotField(name: string, field: Setting.Field): Setting.Field {
	if (!isValidField(field) || typeof field.pipe !== "function" || !hasValidator(field)) {
		throw new TypeError(`Invalid host setting "${name}". Use a Setting descriptor`);
	}
	const hint =
		field.hint.type === "array"
			? Object.freeze({
					type: field.hint.type,
					items: Object.freeze({ type: field.hint.items.type }),
				})
			: Object.freeze({ type: field.hint.type });
	const fallback = Array.isArray(field.fallback)
		? Object.freeze([...field.fallback])
		: field.fallback;
	return Object.freeze({
		...field,
		hint,
		fallback,
		schema: field.schema,
		pipe: field.pipe,
		secret: field.secret,
	});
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
	const entries = Object.entries(extra);
	if (entries.length !== Reflect.ownKeys(extra).length) {
		throw new TypeError("Host setting names must be enumerable string keys");
	}
	const combined: Record<string, Setting.Field> = { ...core };
	for (const [name, field] of entries) {
		if (reservedHarnessKeys.has(name)) {
			throw new TypeError(`Host setting "${name}" is reserved`);
		}
		combined[name] = snapshotField(name, field);
	}
	Effect.runSync(Setting.describe(combined));
	return Object.freeze(combined);
}

const optionalField = (schema: Schema.ConstraintCodec<unknown, unknown, never, unknown>) =>
	Schema.optional(schema);
type OptionalField = ReturnType<typeof optionalField>;

export function composeConfigSchema(
	harnessSettings: Setting.Fields,
	registrations: readonly Registration[],
) {
	const harnessFields: Record<string, OptionalField> = {
		$schema: optionalField(Schema.String),
	};
	for (const [name, field] of Object.entries(harnessSettings)) {
		harnessFields[name] = optionalField(Setting.inputSchema(field));
	}
	const pluginEntries: Record<string, OptionalField> = {};
	for (const registration of registrations) {
		const fields: Record<string, OptionalField> = {};
		for (const [name, field] of Object.entries(registration.plugin.settings)) {
			fields[name] = optionalField(Setting.inputSchema(field));
		}
		pluginEntries[registration.name] = optionalField(Schema.Struct(fields));
	}
	harnessFields["plugins"] = optionalField(Schema.Struct(pluginEntries));
	return Schema.Struct(harnessFields);
}

function matchesScalar(value: unknown, hint: Setting.Scalar): boolean {
	switch (hint.type) {
		case "string":
			return typeof value === "string";
		case "boolean":
			return typeof value === "boolean";
		case "integer":
			return Number.isSafeInteger(value);
	}
}

function expectedScalarMessage(hint: Setting.Scalar): string {
	switch (hint.type) {
		case "string":
			return "Expected a string";
		case "boolean":
			return "Expected a boolean";
		case "integer":
			return "Expected an integer";
	}
}

function expectedHintMessage(hint: Setting.Hint): string {
	return hint.type === "array"
		? `Expected a list of ${hint.items.type}s`
		: expectedScalarMessage(hint);
}

const segmentKey = (segment: PropertyKey | StandardSchemaV1.PathSegment): PropertyKey =>
	typeof segment === "object" ? segment.key : segment;

const settle = <Output>(
	pending: StandardSchemaV1.Result<Output> | PromiseLike<StandardSchemaV1.Result<Output>>,
): Effect.Effect<StandardSchemaV1.Result<Output>> =>
	Predicate.isPromiseLike(pending)
		? Effect.promise(() => Promise.resolve(pending))
		: Effect.succeed(pending);

const makeIssue = (
	source: ConfigIssue["source"],
	filePath: string | undefined,
	path: ReadonlyArray<PropertyKey>,
	message: string,
): ConfigIssue => ({
	source,
	...(filePath === undefined ? {} : { filePath }),
	path,
	message,
});

function hintIssues(
	field: Setting.Field,
	value: unknown,
	basePath: ReadonlyArray<PropertyKey>,
	source: ConfigIssue["source"],
	filePath: string | undefined,
): ConfigIssue[] {
	const { hint } = field;
	if (hint.type !== "array") {
		if (matchesScalar(value, hint)) return [];
		return [
			makeIssue(
				source,
				filePath,
				basePath,
				field.secret === true ? "Invalid value" : expectedScalarMessage(hint),
			),
		];
	}
	if (!Array.isArray(value)) {
		return [
			makeIssue(
				source,
				filePath,
				basePath,
				field.secret === true ? "Invalid value" : expectedHintMessage(hint),
			),
		];
	}
	const issues: ConfigIssue[] = [];
	for (let index = 0; index < value.length; index++) {
		const entry: unknown = value[index];
		if (!matchesScalar(entry, hint.items)) {
			if (field.secret === true) {
				return [makeIssue(source, filePath, basePath, "Invalid value")];
			}
			issues.push(
				makeIssue(
					source,
					filePath,
					[...basePath, index],
					expectedScalarMessage(hint.items),
				),
			);
		}
	}
	return issues;
}

const validateFieldValue = (
	field: Setting.Field,
	value: unknown,
	basePath: ReadonlyArray<PropertyKey>,
	source: ConfigIssue["source"],
	filePath: string | undefined,
): Effect.Effect<ReadonlyArray<ConfigIssue>> => {
	const shapeIssues = hintIssues(field, value, basePath, source, filePath);
	if (shapeIssues.length > 0) return Effect.succeed(shapeIssues);
	const candidate = Array.isArray(value) ? value.slice() : value;
	return Effect.map(settle(field.schema["~standard"].validate(candidate)), (result) => {
		if (result.issues === undefined) return [];
		if (field.secret === true) {
			return [makeIssue(source, filePath, basePath, "Invalid value")];
		}
		const reported =
			result.issues.length === 0 ? [{ message: "Invalid value" }] : result.issues;
		return reported.map((issue) =>
			makeIssue(
				source,
				filePath,
				[...basePath, ...(issue.path ?? []).map(segmentKey)],
				issue.message,
			),
		);
	});
};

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
	if (typeof value === "string") return pathService.resolve(baseDir, value);
	if (Array.isArray(value)) {
		return Object.freeze(
			value.map((entry: unknown) =>
				typeof entry === "string" ? pathService.resolve(baseDir, entry) : entry,
			),
		);
	}
	return copySerialized(value);
}

function formatFieldPath(segments: ReadonlyArray<PropertyKey>): string {
	let text = "";
	for (const key of segments) {
		if (typeof key === "number") text += `[${key}]`;
		else text += text === "" ? String(key) : `.${String(key)}`;
	}
	return text === "" ? "(root)" : text;
}

function formatValidationMessage(issues: ReadonlyArray<ConfigIssue>): string {
	return [
		"Invalid configuration",
		...issues.map((issue) => {
			const origin =
				issue.filePath === undefined ? issue.source : `${issue.source} (${issue.filePath})`;
			return `  [${origin}] ${formatFieldPath(issue.path)}: ${issue.message}`;
		}),
	].join("\n");
}

function ancestorDirs(startDir: string, pathService: Path.Path): readonly string[] {
	const dirs: string[] = [];
	let current = startDir;
	for (let depth = 0; depth < MAX_ANCESTOR_DEPTH; depth++) {
		dirs.push(current);
		const parent = pathService.dirname(current);
		if (parent === current) break;
		current = parent;
	}
	return dirs;
}

const checkConfigExists = (
	source: "user" | "project" | "explicit",
	candidate: string,
	fs: FileSystem.FileSystem,
): Effect.Effect<boolean, ConfigError> =>
	fs.exists(candidate).pipe(
		Effect.mapError(
			() =>
				new ConfigError({
					code: "read_failed",
					source,
					filePath: candidate,
					message: `Failed to access ${source} config at ${candidate}`,
				}),
		),
	);

const discoverUserConfig = (
	cwd: string,
	userConfigDir: string | undefined,
	homeDir: string | undefined,
	fs: FileSystem.FileSystem,
	pathService: Path.Path,
): Effect.Effect<string | undefined, ConfigError> =>
	Effect.gen(function* () {
		const candidates: string[] = [];
		if (userConfigDir !== undefined && userConfigDir.trim().length > 0) {
			candidates.push(pathService.resolve(cwd, userConfigDir, "packall", CONFIG_FILE_NAME));
		}
		if (homeDir !== undefined && homeDir.trim().length > 0) {
			candidates.push(
				pathService.resolve(cwd, homeDir, DOT_CONFIG_DIR, DOT_CONFIG_FILE_NAME),
			);
		}
		const found: string[] = [];
		for (const candidate of new Set(candidates)) {
			if (yield* checkConfigExists("user", candidate, fs)) found.push(candidate);
		}
		if (found.length > 1) {
			return yield* Effect.fail(
				new ConfigError({
					code: "ambiguous_config",
					source: "user",
					paths: Object.freeze(found),
					message: `Multiple user config files found: ${found.join(" and ")}. Keep only one or pass --config <path>.`,
				}),
			);
		}
		return found[0];
	});

const findRepoRootIndex = (
	ancestors: readonly string[],
	fs: FileSystem.FileSystem,
	pathService: Path.Path,
): Effect.Effect<number> =>
	Effect.gen(function* () {
		for (let index = 0; index < ancestors.length; index++) {
			const dir = ancestors[index];
			if (dir === undefined) break;
			const hasGit = yield* fs
				.exists(pathService.join(dir, ".git"))
				.pipe(Effect.orElseSucceed(() => false));
			if (hasGit) return index;
		}
		return -1;
	});

const projectConfigInDir = (
	dir: string,
	fs: FileSystem.FileSystem,
	pathService: Path.Path,
): Effect.Effect<string | undefined, ConfigError> =>
	Effect.gen(function* () {
		const candidates = [
			pathService.join(dir, CONFIG_FILE_NAME),
			pathService.join(dir, DOT_CONFIG_DIR, DOT_CONFIG_FILE_NAME),
		];
		const found: string[] = [];
		for (const candidate of candidates) {
			if (yield* checkConfigExists("project", candidate, fs)) found.push(candidate);
		}
		if (found.length > 1) {
			return yield* Effect.fail(
				new ConfigError({
					code: "ambiguous_config",
					source: "project",
					filePath: dir,
					paths: Object.freeze(found),
					message: `Multiple project config files found in ${dir}: ${found.join(" and ")}. Keep only one or pass --config <path>.`,
				}),
			);
		}
		return found[0];
	});

const discoverProjectConfig = (
	cwd: string,
	fs: FileSystem.FileSystem,
	pathService: Path.Path,
): Effect.Effect<string | undefined, ConfigError> =>
	Effect.gen(function* () {
		const ancestors = ancestorDirs(cwd, pathService);
		const repoRootIndex = yield* findRepoRootIndex(ancestors, fs, pathService);
		const searchDirs = repoRootIndex >= 0 ? ancestors.slice(0, repoRootIndex + 1) : [cwd];
		for (const dir of searchDirs) {
			const found = yield* projectConfigInDir(dir, fs, pathService);
			if (found !== undefined) return found;
		}
		return undefined;
	});

type FileTarget = {
	readonly kind: "user" | "project" | "explicit";
	readonly path: string;
};

type ValidatedLayer = {
	readonly source: ConfigIssue["source"];
	readonly filePath?: string | undefined;
	readonly schema?: string | undefined;
	readonly harness: Readonly<Record<string, unknown>>;
	readonly plugins: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
	readonly issues: readonly ConfigIssue[];
};

const readJsonFile = (
	source: "user" | "project" | "explicit",
	filePath: string,
	fs: FileSystem.FileSystem,
): Effect.Effect<unknown, ConfigError> =>
	Effect.gen(function* () {
		const content = yield* fs.readFileString(filePath).pipe(
			Effect.mapError(
				() =>
					new ConfigError({
						code: "read_failed",
						source,
						filePath,
						message: `Failed to read ${source} config at ${filePath}`,
					}),
			),
		);
		// Do not include V8's `SyntaxError.message`, which can echo raw file excerpts containing secrets.
		return yield* Effect.try({
			try: (): unknown => JSON.parse(content),
			catch: () =>
				new ConfigError({
					code: "parse_error",
					source,
					filePath,
					message: `Invalid JSON in ${source} config (${filePath})`,
				}),
		});
	});

const defaultOrigin: ConfigOrigin = Object.freeze({ kind: "default" });
const cliOrigin: ConfigOrigin = Object.freeze({ kind: "cli" });

type LayerContext = {
	readonly source: ConfigIssue["source"];
	readonly filePath: string | undefined;
	readonly isCli: boolean;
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
		const valid: Record<string, unknown> = {};
		for (const name of Object.keys(raw)) {
			if (skip?.has(name)) continue;
			const field = Object.hasOwn(declared, name) ? declared[name] : undefined;
			if (field === undefined) {
				issues.push(
					makeIssue(ctx.source, ctx.filePath, [...prefix, name], "Unknown setting"),
				);
				continue;
			}
			const value = raw[name];
			if (ctx.isCli && value === undefined) continue;
			const fieldIssues = yield* validateFieldValue(
				field,
				value,
				[...prefix, name],
				ctx.source,
				ctx.filePath,
			);
			if (fieldIssues.length > 0) issues.push(...fieldIssues);
			else valid[name] = copySerialized(value);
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
			issues.push(
				makeIssue(
					ctx.source,
					ctx.filePath,
					["plugins", pluginName],
					canonical === undefined
						? `Unknown plugin ${JSON.stringify(pluginName)}`
						: `Unknown plugin ${JSON.stringify(pluginName)} (use ${JSON.stringify(canonical)})`,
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
		const plugins: Record<string, Record<string, unknown>> = {};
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

function requestOptionError(request: ConfigRequest): ConfigError | undefined {
	if (request.config !== undefined && request.noConfig === true) {
		return new ConfigError({
			code: "conflicting_options",
			message: "Cannot use --config and --no-config together",
		});
	}
	if (request.config !== undefined && !request.config.trim()) {
		return new ConfigError({
			code: "invalid_option",
			message: "Expected a non-empty config file path",
		});
	}
	if (!request.cwd || !request.cwd.trim()) {
		return new ConfigError({
			code: "invalid_option",
			message: "Expected a non-empty working directory",
		});
	}
	return undefined;
}

const discoverTargets = (
	request: ConfigRequest,
	cwd: string,
	fs: FileSystem.FileSystem,
	pathService: Path.Path,
): Effect.Effect<readonly FileTarget[], ConfigError> =>
	Effect.gen(function* () {
		if (request.noConfig === true) return [];
		if (request.config !== undefined) {
			const explicitPath = pathService.resolve(cwd, request.config);
			const exists = yield* checkConfigExists("explicit", explicitPath, fs);
			if (!exists) {
				return yield* Effect.fail(
					new ConfigError({
						code: "not_found",
						source: "explicit",
						filePath: explicitPath,
						message: `Config file not found: ${explicitPath}`,
					}),
				);
			}
			return [{ kind: "explicit", path: explicitPath }];
		}
		const targets: FileTarget[] = [];
		const userPath = yield* discoverUserConfig(
			cwd,
			request.userConfigDir,
			request.homeDir,
			fs,
			pathService,
		);
		if (userPath !== undefined) targets.push({ kind: "user", path: userPath });
		const projectPath = yield* discoverProjectConfig(cwd, fs, pathService);
		if (projectPath !== undefined && projectPath !== userPath) {
			targets.push({ kind: "project", path: projectPath });
		}
		return targets;
	});

function validationErrorFor(issues: readonly ConfigIssue[]): ConfigError {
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

type MergeState = {
	readonly harness: Record<string, unknown>;
	readonly harnessSources: Record<string, ConfigOrigin>;
	readonly plugins: Record<string, Record<string, unknown>>;
	readonly pluginSources: Record<string, Record<string, ConfigOrigin>>;
};

function mergeFields(
	fields: Setting.Fields,
	values: Readonly<Record<string, unknown>>,
	baseDir: string,
	origin: ConfigOrigin,
	pathService: Path.Path,
	targetValues: Record<string, unknown>,
	targetSources: Record<string, ConfigOrigin>,
): Record<string, unknown> {
	const resolvedLayer: Record<string, unknown> = {};
	for (const [name, value] of Object.entries(values)) {
		const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
		if (field === undefined) continue;
		const resolved = resolveFieldValue(field, value, baseDir, pathService);
		resolvedLayer[name] = resolved;
		targetValues[name] = resolved;
		targetSources[name] = origin;
	}
	return resolvedLayer;
}

function seedDefaults(
	harnessSettings: Setting.Fields,
	registrations: readonly Registration[],
	cwd: string,
	pathService: Path.Path,
): MergeState {
	const harness: Record<string, unknown> = {};
	const harnessSources: Record<string, ConfigOrigin> = {};
	const plugins: Record<string, Record<string, unknown>> = {};
	const pluginSources: Record<string, Record<string, ConfigOrigin>> = {};
	for (const [name, field] of Object.entries(harnessSettings)) {
		if (field.fallback !== undefined && field.secret !== true) {
			harness[name] = resolveFieldValue(field, field.fallback, cwd, pathService);
			harnessSources[name] = defaultOrigin;
		}
	}
	for (const registration of registrations) {
		const regValues: Record<string, unknown> = {};
		const regSources: Record<string, ConfigOrigin> = {};
		for (const [name, field] of Object.entries(registration.plugin.settings)) {
			if (field.fallback !== undefined && field.secret !== true) {
				regValues[name] = resolveFieldValue(field, field.fallback, cwd, pathService);
				regSources[name] = defaultOrigin;
			}
		}
		plugins[registration.name] = regValues;
		pluginSources[registration.name] = regSources;
	}
	return { harness, harnessSources, plugins, pluginSources };
}

function applyLayer(
	state: MergeState,
	harnessSettings: Setting.Fields,
	registrationsByName: ReadonlyMap<string, Registration>,
	validated: ValidatedLayer,
	baseDir: string,
	origin: ConfigOrigin,
	pathService: Path.Path,
) {
	const layerHarness = mergeFields(
		harnessSettings,
		validated.harness,
		baseDir,
		origin,
		pathService,
		state.harness,
		state.harnessSources,
	);
	const layerPlugins: Record<string, Readonly<Record<string, unknown>>> = {};
	for (const [pluginName, values] of Object.entries(validated.plugins)) {
		const registration = registrationsByName.get(pluginName);
		const targetValues = state.plugins[pluginName];
		const targetSources = state.pluginSources[pluginName];
		if (
			registration === undefined ||
			targetValues === undefined ||
			targetSources === undefined
		) {
			continue;
		}
		layerPlugins[pluginName] = Object.freeze(
			mergeFields(
				registration.plugin.settings,
				values,
				baseDir,
				origin,
				pathService,
				targetValues,
				targetSources,
			),
		);
	}
	return { harness: Object.freeze(layerHarness), plugins: Object.freeze(layerPlugins) };
}

function freezeResolvedConfig(
	state: MergeState,
	registrations: readonly Registration[],
	layers: readonly ConfigLayer[],
	schemaUri: string | undefined,
): ResolvedConfig {
	const frozenPlugins: Record<string, Readonly<Record<string, unknown>>> = {};
	const frozenPluginSources: Record<string, Readonly<Record<string, ConfigOrigin>>> = {};
	for (const registration of registrations) {
		frozenPlugins[registration.name] = Object.freeze(state.plugins[registration.name] ?? {});
		frozenPluginSources[registration.name] = Object.freeze(
			state.pluginSources[registration.name] ?? {},
		);
	}
	return Object.freeze({
		// oxlint-disable-next-line typescript/consistent-type-assertions -- All seven `CoreHarnessConfig` keys are defaulted in `harnessSettingsOf` and validated above, which TypeScript cannot track through a dynamic loop.
		harness: Object.freeze(state.harness) as CoreHarnessConfig &
			Readonly<Record<string, unknown>>,
		plugins: Object.freeze(frozenPlugins),
		sources: Object.freeze({
			harness: Object.freeze(state.harnessSources),
			plugins: Object.freeze(frozenPluginSources),
		}),
		layers: Object.freeze(layers),
		...(schemaUri === undefined ? {} : { schema: schemaUri }),
	});
}

function mergeValidatedLayers(
	harnessSettings: Setting.Fields,
	registrations: readonly Registration[],
	registrationsByName: ReadonlyMap<string, Registration>,
	validatedFiles: ReadonlyArray<FileTarget & { readonly validated: ValidatedLayer }>,
	validatedCli: ValidatedLayer | undefined,
	cwd: string,
	pathService: Path.Path,
): ResolvedConfig {
	const state = seedDefaults(harnessSettings, registrations, cwd, pathService);
	const layers: ConfigLayer[] = [];
	let schemaUri: string | undefined;
	for (const { kind, path: filePath, validated } of validatedFiles) {
		const origin: ConfigOrigin = Object.freeze({ kind, path: filePath });
		const resolved = applyLayer(
			state,
			harnessSettings,
			registrationsByName,
			validated,
			pathService.dirname(filePath),
			origin,
			pathService,
		);
		if (validated.schema !== undefined) schemaUri = validated.schema;
		layers.push(
			Object.freeze({
				kind,
				path: filePath,
				...(validated.schema === undefined ? {} : { schema: validated.schema }),
				...resolved,
			}),
		);
	}
	if (validatedCli !== undefined) {
		applyLayer(
			state,
			harnessSettings,
			registrationsByName,
			validatedCli,
			cwd,
			cliOrigin,
			pathService,
		);
	}
	return freezeResolvedConfig(state, registrations, layers, schemaUri);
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
	): Effect.Effect<ValidatedLayer> =>
		Effect.gen(function* () {
			const ctx: LayerContext = { source, filePath, isCli: source === "cli" };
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
			const plugins = Object.hasOwn(raw, "plugins")
				? yield* validatePluginsSection(
						raw["plugins"],
						registrationsByName,
						aliasesToCanonical,
						ctx,
						issues,
					)
				: {};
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
				const validated = yield* validateLayer(parsed, target.kind, target.path);
				allIssues.push(...validated.issues);
				validatedFiles.push({ ...target, validated });
			}

			const validatedCli =
				request.cli === undefined
					? undefined
					: yield* validateLayer(request.cli, "cli", undefined);
			if (validatedCli !== undefined) allIssues.push(...validatedCli.issues);
			if (allIssues.length > 0) return yield* Effect.fail(validationErrorFor(allIssues));

			return mergeValidatedLayers(
				harnessSettings,
				registrations,
				registrationsByName,
				validatedFiles,
				validatedCli,
				cwd,
				pathService,
			);
		});
}
