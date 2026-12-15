import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

export const CONFIG_FILE_NAME = "packall.config.json";
const DOT_CONFIG_DIR = ".packall";
const DOT_CONFIG_FILE_NAME = "config.json";
const MAX_ANCESTOR_DEPTH = 256;

/** Where a configuration layer or setting value came from.
 * @since next
 */
export type ConfigSourceKind = "default" | "user" | "project" | "explicit" | "cli";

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

/** One validation problem attributed to a configuration source and field.
 * @since next
 */
export type ConfigIssue = {
	readonly source: ConfigSourceKind;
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
	readonly source?: ConfigSourceKind | undefined;
	readonly filePath?: string | undefined;
	readonly paths?: ReadonlyArray<string> | undefined;
	readonly issues?: ReadonlyArray<ConfigIssue> | undefined;
}> {}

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
					message: `Failed to check ${candidate} during ${source} config discovery`,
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
): Effect.Effect<number, ConfigError> =>
	Effect.gen(function* () {
		for (let index = 0; index < ancestors.length; index++) {
			const dir = ancestors[index];
			if (dir === undefined) break;
			const hasGit = yield* checkConfigExists("project", pathService.join(dir, ".git"), fs);
			if (hasGit) return index;
		}
		return -1;
	});

export const projectConfigInDir = (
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

export type FileTarget = {
	readonly kind: "user" | "project" | "explicit";
	readonly path: string;
};

export const readJsonFile = (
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

export function requestOptionError(request: ConfigRequest): ConfigError | undefined {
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

export const discoverTargets = (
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
