import type { NonEmptyReadonlyArray } from "effect/Array";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { BundlerError } from "./errors.js";

/** One published file: where it lives, what it is called, and how to prove it arrived intact. */
export type PackageDist = {
	readonly tarball: string;
	/**
	 * The file's name in the registry's own layout, e.g. `core-7.24.0.tgz` for
	 * `@babel/core@7.24.0`. Registry-shaped layouts store the file under it.
	 * The backend chooses it, so it need not match the last segment of
	 * `tarball`.
	 */
	readonly filename: string;
	/** SRI string, e.g. `sha512-...`. Preferred over `shasum`. */
	readonly integrity?: string | undefined;
	/** Legacy hex sha1. Still the only checksum on very old versions. */
	readonly shasum?: string | undefined;
	readonly unpackedSize?: number | undefined;
	readonly fileCount?: number | undefined;
};

/**
 * A single published version, as the registry describes it.
 *
 * This is a narrowed view of a package.json — only the fields that affect what
 * has to be downloaded. Unknown fields are ignored rather than rejected,
 * because registries add metadata over time and a bundler that breaks on new
 * metadata is worse than useless.
 */
export type PackageManifest = {
	readonly name: string;
	readonly version: string;

	readonly dependencies?: Readonly<Record<string, string>> | undefined;
	readonly optionalDependencies?: Readonly<Record<string, string>> | undefined;
	readonly peerDependencies?: Readonly<Record<string, string>> | undefined;
	readonly peerDependenciesMeta?:
		| Readonly<Record<string, { readonly optional?: boolean | undefined }>>
		| undefined;
	readonly devDependencies?: Readonly<Record<string, string>> | undefined;
	readonly bundleDependencies?: ReadonlyArray<string> | undefined;

	/** Platform constraints, used when `--platform` narrows optional deps. */
	readonly os?: ReadonlyArray<string> | undefined;
	readonly cpu?: ReadonlyArray<string> | undefined;
	readonly libc?: ReadonlyArray<string> | undefined;

	readonly deprecated?: string | undefined;

	/**
	 * The files published for this version. An npm version has exactly one. A
	 * backend drops a version it has no file for, so there is always a first.
	 */
	readonly dists: NonEmptyReadonlyArray<PackageDist>;
};

/** Everything the registry knows about one package. */
export type Packument = {
	readonly name: string;
	/** `{ latest: "1.2.3", next: "2.0.0-beta.1" }` */
	readonly distTags: Readonly<Record<string, string>>;
	/** Every published version, keyed by version string. */
	readonly versions: Readonly<Record<string, PackageManifest>>;
};

export declare namespace Registry {
	/** The set of operations a registry backend has to provide. */
	export type Service = {
		/** Short identifier for the manifest and for error messages, e.g. `"npm"`. */
		readonly kind: string;

		/**
		 * The registry URL that will actually be used for a given package, after
		 * per-scope configuration is applied. Used for reporting only.
		 */
		readonly registryFor: (packageName: string) => string;

		/**
		 * Cheap liveness check, run once before any real work.
		 *
		 * This is what turns "hangs forever behind a dead VPN" into a five-second
		 * error naming the host we could not reach.
		 */
		readonly preflight: Effect.Effect<void, BundlerError>;

		/**
		 * Full metadata for a package. Implementations are expected to memoise:
		 * the dependency walk asks for the same popular packages repeatedly.
		 */
		readonly packument: (packageName: string) => Effect.Effect<Packument, BundlerError>;

		/**
		 * Fetches the bytes of one file. `dist` is one of `manifest.dists`; the
		 * manifest says which package it belongs to.
		 */
		readonly download: (
			manifest: PackageManifest,
			dist: PackageDist,
		) => Effect.Effect<Uint8Array, BundlerError>;
	};
}

/**
 * Service tag for the registry backend.
 *
 * The engine's only route to a registry. Version selection, the dependency
 * walk, layout and archiving are all written against these four operations, so
 * backing a registry that does not speak the npm protocol means implementing
 * this interface and nothing else.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Registry } from "@packall/core"
 *
 * const program = Effect.gen(function*() {
 *   const registry = yield* Registry
 *   return yield* registry.packument("lodash")
 * })
 * ```
 */
export class Registry extends Context.Service<Registry, Registry.Service>()(
	"@packall/core/Registry",
) {}
