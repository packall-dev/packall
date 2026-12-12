import type { NonEmptyReadonlyArray } from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { HashEncoding } from "./enums/hash-encoding.js";
import type { BundlerError } from "./errors.js";

export type DistHash = {
	/** The algorithm's name in lower case, with no hyphen: `sha512`. */
	readonly algorithm: string;
	/** The digest as the registry wrote it, in `encoding`. */
	readonly digest: string;
	readonly encoding: HashEncoding;
};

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
	 * means to be checked. A file with no supported checksum counts as
	 * unverified even when verification is off.
	 */
	readonly hashes: ReadonlyArray<DistHash>;
	/** The file's length in bytes, where the registry gives it. */
	readonly size?: number | undefined;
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
	/**
	 * Whether the dependency is optional, as its package declares it. By default,
	 * `Ecosystem.requiresEdge` lets the run continue past an optional edge that
	 * cannot be resolved.
	 */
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

	/**
	 * The dependencies the packument lists for the version, in the order the walk
	 * follows them. Empty where the registry publishes them per file, which
	 * `Registry.Service.metadata` reads. In a resolution, the edges the walk
	 * read from the version's files.
	 */
	readonly edges: ReadonlyArray<Edge<EdgeMetadata>>;
	readonly metadata: PackageMetadata;

	readonly deprecated?: string | undefined;

	/**
	 * The files published for this version. An npm version has exactly one. A
	 * backend drops a version it has no file for, so there is always a first.
	 */
	readonly dists: NonEmptyReadonlyArray<PackageDist>;
};

/** What one published file says about the dependencies of its version. */
export type FileMetadata<EdgeMetadata = unknown> =
	| { readonly _tag: "Read"; readonly edges: ReadonlyArray<Edge<EdgeMetadata>> }
	/** The file cannot say without being built, or not in a form the backend reads, and why. */
	| { readonly _tag: "Unknown"; readonly reason: string };

/** What building a file needs, as the file itself declares it. */
export type BuildRequirements =
	/** Each requirement in the ecosystem's own syntax, as the file writes it. */
	| { readonly _tag: "Read"; readonly requirements: ReadonlyArray<string> }
	/** The file does not say in a form the backend reads, or could not be fetched, and why. */
	| { readonly _tag: "Unknown"; readonly reason: string };

/** Everything the registry knows about one package. */
export type Packument<EdgeMetadata = unknown, PackageMetadata = unknown> = {
	readonly name: string;
	/** `{ latest: "1.2.3", next: "2.0.0-beta.1" }` */
	readonly distTags: Readonly<Record<string, string>>;
	readonly versions: Readonly<Record<string, PackageManifest<EdgeMetadata, PackageMetadata>>>;
};

export declare namespace Registry {
	/** The set of operations a registry backend has to provide. */
	export type Service = {
		/** Short identifier for the backend, e.g. `"npm"`. */
		readonly kind: string;

		/**
		 * The registries to ask for a package, in the order to ask them. The
		 * backend builds the list from its own configuration. The engine asks
		 * the first, and the ones after it only when the run allows a fallback.
		 */
		readonly candidates: (packageName: string) => NonEmptyReadonlyArray<string>;

		/**
		 * A bounded liveness check. Each execution of `plan` or `planLocked`
		 * runs it once per backend it uses, before resolution.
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
		 * What one file says about its version's dependencies. `dist` is one of
		 * `manifest.dists`, and `registry` the one whose `packument` returned
		 * `manifest`.
		 *
		 * The engine asks before it follows a version's edges, and the edges it
		 * follows are the ones this returns, not `manifest.edges`. A registry
		 * whose packument already lists them answers from it. One that publishes
		 * dependencies per file reads them from the file, and answers `Unknown`
		 * when the file cannot tell, so the engine can ask the next. Fails only
		 * when the registry cannot be asked. The engine asks once per file and
		 * run, and again only after asking failed.
		 */
		readonly metadata: (
			manifest: PackageManifest,
			dist: PackageDist,
			registry: string,
		) => Effect.Effect<FileMetadata, BundlerError>;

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

		/**
		 * What building a file needs, read from the file. `dist`, `manifest` and
		 * `registry` are as `download` takes them. The engine asks only about a
		 * file its ecosystem's `builtFiles` names, to say in a warning what
		 * installing it needs, and treats a failure as an `Unknown` answer.
		 * Absent, the engine says the registry does not read them.
		 */
		readonly buildRequirements?:
			| ((
					manifest: PackageManifest,
					dist: PackageDist,
					registry: string,
			  ) => Effect.Effect<BuildRequirements, BundlerError>)
			| undefined;

		/**
		 * The length in bytes of a file whose `size` the packument does not give,
		 * asked of the registry without downloading the file, or `undefined` when
		 * the registry does not say. `dist`, `manifest` and `registry` are as
		 * `download` takes them. The engine asks only about a platform-specific
		 * file, when the bundle's size threshold needs it, and treats a failure
		 * as no answer. Absent, the engine never asks.
		 */
		readonly size?:
			| ((
					manifest: PackageManifest,
					dist: PackageDist,
					registry: string,
			  ) => Effect.Effect<number | undefined, BundlerError>)
			| undefined;
	};
}

/**
 * Service tag for one ecosystem's registry backend.
 *
 * The engine's only route to a registry, reached through `Registries`, which
 * holds one for each ecosystem in the run. The dependency walk, layout and
 * archiving are all written against these operations, and the rules for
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

export declare namespace Registries {
	/** The registry backends of a run, by the id of the ecosystem each serves. */
	export type Service = {
		readonly of: (ecosystem: string) => Registry.Service | undefined;
	};
}

/**
 * Service tag for a run's registry backends, one for each ecosystem it
 * fetches from.
 *
 * The engine reaches every registry through this. A package is fetched by the
 * backend of its own ecosystem, so two ecosystems that publish the same name
 * never answer for each other. `layerRegistries` builds it from one `Registry`
 * layer for each ecosystem.
 */
export class Registries extends Context.Service<Registries, Registries.Service>()(
	"@packall/core/Registries",
) {}

/**
 * Provides `Registries` from one `Registry` layer for each ecosystem, keyed by
 * the ecosystem's id.
 *
 * @example
 * ```ts
 * import * as Layer from "effect/Layer"
 * import { layerRegistries, Registry } from "@packall/core"
 *
 * // `ecosystem` is an `Ecosystem`, and `backend` the `Registry.Service` that serves it.
 * const registries = layerRegistries({ [ecosystem.id]: Layer.succeed(Registry)(backend) })
 * ```
 */
export const layerRegistries = <E, R>(
	backends: Readonly<Record<string, Layer.Layer<Registry, E, R>>>,
): Layer.Layer<Registries, E, R> =>
	Layer.effect(Registries)(
		Effect.gen(function* () {
			const byId = new Map<string, Registry.Service>();
			for (const [id, backend] of Object.entries(backends)) {
				byId.set(id, Context.get(yield* Layer.build(backend), Registry));
			}
			return { of: (id) => byId.get(id) };
		}),
	);

/**
 * The backend that fetches the packages of the ecosystem with this id.
 *
 * Dies when the run has none. A host builds a backend for every ecosystem its
 * specs and files name, so this means the host left one out.
 */
export const registryFor = (
	ecosystem: string,
): Effect.Effect<Registry.Service, never, Registries> =>
	Effect.gen(function* () {
		const registry = (yield* Registries).of(ecosystem);
		if (registry === undefined) {
			return yield* Effect.die(
				new Error(`no registry for the ecosystem "${ecosystem}" in this run`),
			);
		}
		return registry;
	});
