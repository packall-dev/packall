/**
 * Where the `.npmrc` comes from.
 *
 * Discovery is a property of the host, not of the npm protocol. On a
 * workstation it means walking `./.npmrc`, `$NPM_CONFIG_USERCONFIG` and
 * `~/.npmrc` in npm's own precedence order — a home directory, a working
 * directory and an environment, none of which a browser has.
 *
 * So the browser does not implement a degraded version of that search. It
 * implements the truth: there is nothing to discover, and here is the file you
 * were handed. Both answer the same question and the handler cannot tell which
 * one replied.
 */
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type { NpmrcConfig } from "@packall/registry-npm";

/** A resolved `.npmrc`, and where its values came from. */
export type LoadedNpmrc = {
	readonly config: NpmrcConfig;
	/** Sources that were read, in precedence order, for reporting. */
	readonly sources: ReadonlyArray<string>;
};

export declare namespace Npmrc {
	export type Service = {
		/**
		 * Resolves the configuration in force.
		 *
		 * `explicitPath` is `--npmrc`, which outranks everything a host would find
		 * on its own.
		 */
		readonly load: (
			explicitPath: string | undefined,
		) => Effect.Effect<LoadedNpmrc, never, FileSystem.FileSystem | Path.Path>;
	};
}

/** Service tag for `.npmrc` resolution. */
export class Npmrc extends Context.Service<Npmrc, Npmrc.Service>()("@packall/cli/Npmrc") {}
