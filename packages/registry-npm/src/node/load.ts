/**
 * Locating and loading `.npmrc` files.
 *
 * Node-only, and behind `@packall/registry-npm/node` for that reason: reading
 * the places npm reads means a home directory, a working directory and an
 * environment, none of which a browser has. A browser is *handed* an `.npmrc`
 * rather than going looking for one, so it parses that text with `parseNpmrc`
 * and never comes near this module.
 *
 * Reads the same places npm does, in the same precedence order: `./.npmrc`,
 * then `$NPM_CONFIG_USERCONFIG`, then `~/.npmrc`, each overriding the last.
 *
 * Missing files are not an error — see `notes/requirements.md` § FR-14.
 */

import { homedir } from "node:os";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { emptyNpmrc, mergeNpmrc, parseNpmrc } from "../npmrc/parse.js";
import type { TlsSettings } from "../npmrc/tls.js";
import type { NpmrcConfig } from "../npmrc/types.js";
import { resolveTls } from "./tls.js";

/** Where a config value came from, for `--verbose` reporting. */
export type LoadedNpmrc = {
	readonly config: NpmrcConfig;
	/** Files that existed and were read, in precedence order. */
	readonly sources: ReadonlyArray<string>;
	/**
	 * TLS trust, resolved.
	 *
	 * Settled here rather than at the transport because `cafile` is a path in
	 * this file, and this is the layer that already has a filesystem. What comes
	 * out is plain data, which is what lets the transport stay a pure function of
	 * its options.
	 */
	readonly tls: TlsSettings;
	/** Configuration that was understood but could not be honoured. */
	readonly warnings: ReadonlyArray<string>;
};

/**
 * Loads and merges `.npmrc` files.
 *
 * Precedence, highest first:
 *
 * 1. `$NPM_CONFIG_REGISTRY` / `$npm_config_registry` — **the registry only**
 * 2. an explicit `--npmrc <path>`
 * 3. `$NPM_CONFIG_USERCONFIG`
 * 4. `./.npmrc` in the current directory
 * 5. `~/.npmrc`
 *
 * The environment sitting above the explicit path surprises people, and it is
 * npm's own ordering — env beats every config file, and `--npmrc` names a file.
 * It bites because `npm run` and `pnpm run` **export** `npm_config_registry`, so
 * a run from inside a package script quietly takes the package manager's
 * registry rather than the one in the file it was pointed at. The symptom is a
 * 404 against `registry.npmjs.org` with a `.npmrc` that reads perfectly.
 *
 * It reaches the default registry only. Credentials come from the files
 * regardless, and a `@scope:registry` in a file still wins for its own scope,
 * because the scope lookup happens before the default is consulted.
 *
 * `--registry` outranks all of it, which is the escape hatch when something in
 * the environment is deciding this and you would rather it did not.
 *
 * npm also consults a global (prefix-level) config; it is omitted deliberately
 * because it almost never carries registry credentials and locating it
 * reliably means shelling out to npm.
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

		// Deduplicate: `--npmrc ./.npmrc` and the implicit `./.npmrc` are the same
		// file, and reading it twice would be harmless but confusing to report.
		for (const candidate of new Set(candidates)) {
			const content = yield* readIfPresent(candidate);
			if (content === null) continue;
			configs.push(parseNpmrc(content, env));
			sources.push(candidate);
		}

		// `npm_config_registry` is what `npm run` exports into scripts, so
		// honouring it makes the tool behave sensibly inside package scripts.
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
