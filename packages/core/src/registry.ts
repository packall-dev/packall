import type { NonEmptyReadonlyArray } from "effect/Array";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { HashEncoding } from "./enums/hash-encoding.js";
import type { BundlerError } from "./errors.js";

/** One checksum a registry published for a file. */
export type DistHash = {
	/** The algorithm's name in lower case, with no hyphen: `sha512`. */
	readonly algorithm: string;
	/** The digest as the registry wrote it, in `encoding`. */
	readonly digest: string;
	readonly encoding: HashEncoding;
};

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
	/**
	 * The checksums a download is checked against, of which the engine uses the
	 * strongest it can compute. A backend lists only the ones its registry
	 * means to be checked. A file with none is reported as unverified.
	 */
	readonly hashes: ReadonlyArray<DistHash>;
	readonly unpackedSize?: number | undefined;
	readonly fileCount?: number | undefined;
};

/**
 * One dependency of a published version, as its ecosystem describes it.
 *
 * `Metadata` is the ecosystem's own. The engine never reads it, and hands the
 * edge back to the ecosystem its package names.
 */
export type Edge<Metadata = unknown> = {
	/** The name the depending package gives the dependency. */
	readonly name: string;
	/** What the edge asks for, in the ecosystem's own syntax: `^18.2.0`. */
	readonly requirement: string;
	/** Whether the run continues when the edge cannot be resolved. */
	readonly optional: boolean;
	/** Names the edge in a reason: `optional` in `optional:esbuild@0.23.0`. */
	readonly label: string;
	readonly metadata: Metadata;
};

/**
 * A single published version, as the registry describes it.
 *
 * Only what affects what has to be downloaded: the version's edges, its files,
 * and whatever else its ecosystem needs to answer for it. That travels in
 * `metadata`, which the engine never reads.
 */
export type PackageManifest<EdgeMetadata = unknown, PackageMetadata = unknown> = {
	readonly name: string;
	readonly version: string;

	/** Every dependency the version declares, in the order the walk follows them. */
	readonly edges: ReadonlyArray<Edge<EdgeMetadata>>;
	readonly metadata: PackageMetadata;

	readonly deprecated?: string | undefined;

	/**
	 * The files published for this version. An npm version has exactly one. A
	 * backend drops a version it has no file for, so there is always a first.
	 */
	readonly dists: NonEmptyReadonlyArray<PackageDist>;
};

/** Everything the registry knows about one package. */
export type Packument<EdgeMetadata = unknown, PackageMetadata = unknown> = {
	readonly name: string;
	/** `{ latest: "1.2.3", next: "2.0.0-beta.1" }` */
	readonly distTags: Readonly<Record<string, string>>;
	/** Every published version, keyed by version string. */
	readonly versions: Readonly<Record<string, PackageManifest<EdgeMetadata, PackageMetadata>>>;
};

export declare namespace Registry {
	/** The set of operations a registry backend has to provide. */
	export type Service = {
		/** Short identifier for the manifest and for error messages, e.g. `"npm"`. */
		readonly kind: string;

		/**
		 * The registries to ask for a package, in the order to ask them. The
		 * backend builds the list from its own configuration. The engine asks
		 * the first, and the ones after it only when the run allows a fallback.
		 */
		readonly candidates: (packageName: string) => NonEmptyReadonlyArray<string>;

		/**
		 * Cheap liveness check, run once before any real work.
		 *
		 * This is what turns "hangs forever behind a dead VPN" into a five-second
		 * error naming the host we could not reach.
		 */
		readonly preflight: Effect.Effect<void, BundlerError>;

		/**
		 * Full metadata for a package, as `registry` holds it. `registry` is one
		 * of `candidates(packageName)`. Fails with `PackageNotFoundError` when
		 * that registry does not know the package. Implementations are expected
		 * to memoise: the dependency walk asks for the same popular packages
		 * repeatedly.
		 */
		readonly packument: (
			packageName: string,
			registry: string,
		) => Effect.Effect<Packument, BundlerError>;

		/**
		 * Fetches the bytes of one file. `dist` is one of `manifest.dists`; the
		 * manifest says which package it belongs to, and `registry` is the one
		 * whose `packument` returned that manifest.
		 */
		readonly download: (
			manifest: PackageManifest,
			dist: PackageDist,
			registry: string,
		) => Effect.Effect<Uint8Array, BundlerError>;
	};
}

/**
 * Service tag for the registry backend.
 *
 * The engine's only route to a registry. The dependency walk, layout and
 * archiving are all written against these four operations, and the rules for
 * reading what they return belong to the package's `Ecosystem`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Registry } from "@packall/core"
 *
 * const program = Effect.gen(function*() {
 *   const registry = yield* Registry
 *   const [first] = registry.candidates("lodash")
 *   return yield* registry.packument("lodash", first)
 * })
 * ```
 */
export class Registry extends Context.Service<Registry, Registry.Service>()(
	"@packall/core/Registry",
) {}
