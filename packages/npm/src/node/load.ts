import { homedir } from "node:os";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { emptyNpmrc, mergeNpmrc, parseNpmrc } from "../npmrc/parse.js";
import type { LoadedNpmrc } from "../npmrc/service.js";
import type { NpmrcConfig } from "../npmrc/types.js";
import { resolveTls } from "./tls.js";

/**
 * Loads and merges `.npmrc` files. Precedence, highest first:
 *
 * 1. `$NPM_CONFIG_REGISTRY` / `$npm_config_registry`, for the default registry only
 * 2. an explicit `--npmrc <path>`
 * 3. `$NPM_CONFIG_USERCONFIG`
 * 4. `./.npmrc` in the current directory
 * 5. `~/.npmrc`
 *
 * The environment comes above the explicit path because npm ranks it above every config file.
 * Credentials still come from the files, and a `@scope:registry` in a file still wins for its own
 * scope.
 *
 * Registries named for a run rank against this configuration by kind. A `Scope` entry is asked
 * ahead of everything here. A `CatchAll` entry replaces every registry here. A `Default` entry
 * replaces the default registry only.
 *
 * Missing files are not an error. npm's global (prefix-level) config is not read, because locating
 * it reliably means running npm.
 */
export const load = (options?: {
	readonly explicitPath?: string | undefined;
	readonly cwd?: string | undefined;
	readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}): Effect.Effect<LoadedNpmrc, never, FileSystem.FileSystem | Path.Path> =>
	Effect.gen(function* () {
		const path = yield* Path.Path;
		const env = options?.env ?? process.env;
		const cwd = options?.cwd ?? process.cwd();

		const candidates: Array<string> = [];
		if (options?.explicitPath !== undefined) candidates.push(options.explicitPath);
		if (env["NPM_CONFIG_USERCONFIG"] !== undefined)
			candidates.push(env["NPM_CONFIG_USERCONFIG"]);
		candidates.push(path.join(cwd, ".npmrc"));

		const home = safeHomedir();
		if (home !== undefined) candidates.push(path.join(home, ".npmrc"));

		const configs: Array<NpmrcConfig> = [];
		const sources: Array<string> = [];

		// `--npmrc ./.npmrc` and the implicit `./.npmrc` are the same file, which should be
		// reported once.
		for (const candidate of new Set(candidates)) {
			const content = yield* readIfPresent(candidate);
			if (content === null) continue;
			configs.push(parseNpmrc(content, env));
			sources.push(candidate);
		}

		// `npm run` and `pnpm run` export `npm_config_registry` into the scripts they start, so a
		// run from inside a package script takes the package manager's registry and ignores the
		// `.npmrc` it was pointed at. That is npm's ordering.
		const envRegistry = env["NPM_CONFIG_REGISTRY"] ?? env["npm_config_registry"];
		if (envRegistry !== undefined && envRegistry.length > 0) {
			configs.unshift({ entries: new Map([["registry", envRegistry]]) });
			sources.unshift("(environment) NPM_CONFIG_REGISTRY");
		}

		const config = configs.length === 0 ? emptyNpmrc : mergeNpmrc(...configs);
		const tls = yield* resolveTls(config);

		return { config, sources, tls: tls.settings, warnings: tls.warnings };
	});

/** Reads a file, returning `null` when it is absent or unreadable. */
const readIfPresent = (
	filePath: string,
): Effect.Effect<string | null, never, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const exists = yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false));
		if (!exists) return null;
		return yield* fs
			.readFileString(filePath)
			.pipe(Effect.orElseSucceed((): string | null => null));
	});

const safeHomedir = (): string | undefined => {
	try {
		const home = homedir();
		return home.length > 0 ? home : undefined;
	} catch {
		return undefined;
	}
};
