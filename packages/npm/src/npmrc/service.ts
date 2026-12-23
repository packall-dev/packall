import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";

import type { TlsSettings } from "@packall/core";
import type { NpmrcConfig } from "./types.js";

/** A resolved `.npmrc`, and where its values came from. */
export type LoadedNpmrc = {
	readonly config: NpmrcConfig;
	/** In precedence order. */
	readonly sources: ReadonlyArray<string>;
	/** TLS trust, with `cafile` already read by the host. */
	readonly tls: TlsSettings;
	/**
	 * Configuration that was read but could not be applied, such as a `cafile` that does not open.
	 * The system store may still complete the run.
	 */
	readonly warnings: ReadonlyArray<string>;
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

export class Npmrc extends Context.Service<Npmrc, Npmrc.Service>()("@packall/npm/Npmrc") {}
