import * as Result from "effect/Result";

import type { InputFileKind } from "../enums/input-file-kind.js";
import type { Layout } from "../enums/layout.js";
import type {
	InvalidInputFileError,
	LockfileError,
	NoMatchingVersionsError,
	UnrecognizedInputFileError,
	VersionNotFoundError,
} from "../errors.js";
import type { LockedTree } from "../lockfile/types.js";
import type {
	BuildRequirements,
	Edge,
	PackageDist,
	PackageManifest,
	Packument,
} from "../registry.js";
import type { PackageSpec, Selector } from "../spec.js";

/**
 * The router supplies the full input, including any prefix, when it turns
 * an invalid spec's reason into an `InvalidSpecError`.
 *
 * @since next
 */
export type SpecParse =
	| { readonly _tag: "Parsed"; readonly spec: PackageSpec }
	| { readonly _tag: "Invalid"; readonly reason: string };

/** A file a bundle holds that is built where it is installed. */
export type BuiltFile = {
	readonly dist: PackageDist;
	/** The environments the bundle holds it for, each one of `Ecosystem.environments()`. */
	readonly environments: ReadonlyArray<string>;
};

/** What an ecosystem read from an input file. `EdgeMetadata` is what it keeps on a lockfile's edges. */
export type InputFileResult<EdgeMetadata = unknown> = {
	readonly kind: InputFileKind;
	/**
	 * The specs the file names. A manifest that names none is read only through
	 * its lockfile, so a run that finds no lockfile for it fails.
	 */
	readonly specs: ReadonlyArray<PackageSpec>;
	/** Entries that were recognised but cannot be bundled from a registry. */
	readonly warnings: ReadonlyArray<string>;
	/**
	 * The pinned graph, set only for a lockfile.
	 *
	 * `specs` carries the same roots for display, but a lockfile run must resolve
	 * from this — see `locked-resolve` for why re-resolving the roots' ranges
	 * would quietly produce a different bundle.
	 */
	readonly lockfile?: LockedTree<EdgeMetadata> | undefined;
	/**
	 * Names of the entries a manifest always installs.
	 *
	 * Used to check a lockfile against the manifest beside it. An entry that may
	 * legitimately be absent from a lockfile, such as an optional dependency
	 * that failed to build, stays out: including it would turn a useful
	 * staleness check into a false alarm.
	 */
	readonly required?: ReadonlyArray<string> | undefined;
	/**
	 * Whether a lockfile beside the file, or above it, can pin it, so the run
	 * looks for one, and `--lockfile` may name one. Absent, it can, unless the
	 * file is a lockfile itself.
	 */
	readonly lockable?: boolean | undefined;
	/**
	 * What the file says that only its ecosystem reads, such as the
	 * interpreters a Python project supports. A command hands it back to the
	 * ecosystem it read the file for when it builds that ecosystem for the run.
	 */
	readonly settings?: unknown;
};

/** A file another input file includes, read for its ecosystem. */
export type IncludedFile = {
	/** Where it was read from: the path as written, against the including file's directory. */
	readonly path: string;
	readonly content: string;
};

/**
 * How an input file is read. Which of its entries become root specs is the
 * ecosystem's own to decide, from the options it was built with.
 */
export type InputFileOptions = {
	/**
	 * For a lockfile, which workspace member's dependencies are the roots.
	 *
	 * Set when a package.json found its lockfile by walking up: the file then
	 * covers the whole repository, and only one member of it was asked for.
	 */
	readonly importer?: string | undefined;
	/**
	 * Finds a file that `from` includes by `path`, as written in `from`, or
	 * `undefined` for one that was not read. The files read are the ones
	 * `Ecosystem.includedFiles` names, and the ones they name in turn.
	 */
	readonly included?: ((from: string, path: string) => IncludedFile | undefined) | undefined;
};

export type LockfileName = {
	readonly name: string;
	/**
	 * The tool that writes the file, which is also the `--lockfile` value that
	 * asks for it: `npm`. Several names may share one.
	 */
	readonly format: string;
};

export type VersionSelection = {
	/** Take every version a range admits, and not only the best. */
	readonly all: boolean;
	/**
	 * With `all`, keep at most this many, best first. The engine passes a
	 * positive integer or nothing, so an implementation need not check it.
	 */
	readonly maxVersions?: number | undefined;
	/** Let prereleases satisfy ranges that would not normally admit them. */
	readonly includePrerelease: boolean;
	/**
	 * The environment the versions are for, one of the ecosystem's
	 * `environments`. A version that does not install there is not selected.
	 * An exact selector names its version wherever it is asked, since the
	 * engine asks for a version it already selected that way. `undefined`
	 * stands for no one environment, and every version counts.
	 */
	readonly environment?: string | undefined;
};

export type EdgeTarget =
	/**
	 * A package a registry serves. `name` is the edge's own unless the
	 * requirement names another. `features` are what the edge asks of the
	 * package beyond a version, as `PackageSpec.features` are a spec's.
	 */
	| {
			readonly _tag: "Registry";
			readonly name: string;
			readonly selector: Selector;
			readonly features?: ReadonlyArray<string> | undefined;
	  }
	/** Something no registry serves, and why. */
	| { readonly _tag: "Unsupported"; readonly reason: string };

/** What one version of a root reaches in one environment, as `Ecosystem.settleEnvironments` is handed it. */
export type EnvironmentClosure<EdgeMetadata = unknown, PackageMetadata = unknown> = {
	/** One of the ecosystem's `environments()` the version was resolved in. */
	readonly environment: string | undefined;
	/** Every version the version's walk there reached, its own included. */
	readonly manifests: ReadonlyArray<PackageManifest<EdgeMetadata, PackageMetadata>>;
};

/** An environment a bundle leaves out for one version of a root, as `Ecosystem.settleEnvironments` returns it. */
export type LeftOutEnvironment = {
	readonly environment: string;
	/** Why, as a clause the run prints: `numpy==2.2.6 publishes compiled wheels, and none for Python 3.14`. */
	readonly reason: string;
};

/** One ecosystem's part of the import guide a bundle ships with, as Markdown. */
export type ImportGuideSection = {
	/** What the bundle holds and how its files are laid out. It opens the guide. */
	readonly contents: string;
	/**
	 * How to import the files, under headings of its own. It closes the guide.
	 * Each heading starts a line with `#`, and in a bundle that keeps each
	 * ecosystem's files apart the engine moves it one level down.
	 */
	readonly instructions: string;
};

/** A file an ecosystem writes beside its packages in a tree, such as an index an installer reads. */
export type IndexFile = {
	/** Where it sits, as `Ecosystem.treePath` places a package's files: `simple/index.html`. */
	readonly path: string;
	readonly contents: string;
};

/**
 * The rules of one package ecosystem, answered as if it were the only one in
 * the run.
 *
 * Each implementation lives with its ecosystem's registry backend, and the
 * application composes the ones it supports into a router with
 * `makeEcosystems`.
 *
 * `EdgeMetadata` and `PackageMetadata` are what the ecosystem keeps on an edge
 * and on a manifest. The engine carries both and reads neither, and hands
 * every edge and manifest back to the ecosystem its package names.
 */
export abstract class Ecosystem<EdgeMetadata = unknown, PackageMetadata = unknown> {
	/** Names the ecosystem, and is the prefix that selects it: `npm` in `npm:react`. */
	abstract readonly id: string;

	/**
	 * Whether an installation holds one version of each package, as a Python
	 * environment does, where other installers nest several side by side.
	 *
	 * When it does, a walk that reaches a package through several dependencies
	 * also takes the best version that satisfies all of them, beside each one's
	 * best match, and fails with `VersionConflictError` when no version
	 * satisfies the ones that are required. By default it does not, and each
	 * dependency's best match is all a walk takes.
	 */
	readonly installsOneVersion: boolean = false;

	/**
	 * The lockfiles this ecosystem reads, in the order a directory holding
	 * several is searched.
	 */
	abstract readonly lockfiles: ReadonlyArray<LockfileName>;

	/**
	 * Parses a spec written in this ecosystem's own syntax, with no prefix:
	 * `react@^19`, never `npm:react@^19`. Return the text as `spec.raw` and leave
	 * `spec.ecosystem` unset. For invalid input, return just the reason in
	 * `Invalid` so the router can name the original spec.
	 */
	abstract parseSpec(text: string): SpecParse;

	/**
	 * Writes a package at one version the way this ecosystem does, with no
	 * prefix: `react@19.2.8`, never `npm:react@19.2.8`.
	 */
	abstract formatPackage(name: string, version: string): string;

	/**
	 * Writes a spec the way this ecosystem's `parseSpec` reads it, with no
	 * prefix: `react@^19`, never `npm:react@^19`. `features` are the spec's
	 * own, empty when it asks for none, and `condition` is its own, `undefined`
	 * when it has none.
	 */
	abstract formatSpec(
		name: string,
		selector: Selector,
		features: ReadonlyArray<string>,
		condition: string | undefined,
	): string;

	/**
	 * The ecosystem may use `filePath` to recognise or interpret the content
	 * and to identify the file in diagnostics.
	 *
	 * Fails with `UnrecognizedInputFileError` when the content is no file this
	 * ecosystem reads. Fails with `InvalidInputFileError` when the run cannot
	 * use the file: it is empty or malformed, it is a format the ecosystem knows
	 * and does not read, or it holds nothing to bundle. Fails with
	 * `LockfileError` when a lockfile this ecosystem reads cannot be parsed.
	 */
	abstract readInputFile(
		filePath: string,
		content: string,
		options: InputFileOptions,
	): Result.Result<
		InputFileResult<EdgeMetadata>,
		InvalidInputFileError | UnrecognizedInputFileError | LockfileError
	>;

	/**
	 * The files an input file includes, each as its content writes it, relative
	 * to the file's directory or absolute. The run reads them, and the ones they
	 * include, before `readInputFile`, which finds them through
	 * `options.included`. None by default.
	 */
	includedFiles(_filePath: string, _content: string): ReadonlyArray<string> {
		return [];
	}

	/**
	 * The versions of a package that a selector names, best first. A range
	 * yields its one best match unless `selection.all` asks for every match.
	 *
	 * Fails with `VersionNotFoundError` when an exact version is not published,
	 * and with `NoMatchingVersionsError` when no version satisfies a range or a
	 * tag.
	 */
	abstract selectVersions(
		packument: Packument<EdgeMetadata, PackageMetadata>,
		selector: Selector,
		selection: VersionSelection,
	): Result.Result<ReadonlyArray<string>, VersionNotFoundError | NoMatchingVersionsError>;

	/**
	 * Orders two versions of one package: negative when `a` is the older, zero
	 * when they are the same version.
	 */
	abstract compareVersions(a: string, b: string): number;

	/**
	 * The environments a bundle installs into, each resolved on its own: a
	 * root's versions are selected for each one, and its closure walked once in
	 * each, with every edge judged there. The bundle holds the union. Each is a
	 * name the ecosystem gives it, `Python 3.12`, which the run prints in
	 * messages and hands back to `selectVersions`, `followsEdge` and
	 * `requiresEdge`.
	 *
	 * By default one, `undefined`, which stands for no one environment: every
	 * version and edge is judged alike wherever the bundle installs.
	 */
	environments(): ReadonlyArray<string | undefined> {
		return [undefined];
	}

	/**
	 * The environments one version of a root was resolved in that the bundle
	 * leaves it out of, each with why, given what the version's closure holds
	 * in each. `closures` has one entry for each environment the version's
	 * walks completed in. The engine asks once the root has been walked in all
	 * of them, once for each of its versions, and takes each version's closure
	 * from the rest alone. A version every environment would be left out of
	 * keeps them all, and the run warns with each reason. By default none is
	 * left out.
	 */
	settleEnvironments(
		_closures: ReadonlyArray<EnvironmentClosure<EdgeMetadata, PackageMetadata>>,
	): ReadonlyArray<LeftOutEnvironment> {
		return [];
	}

	/**
	 * Whether a spec's `condition` lets it apply in `environment`, one of
	 * `environments`. A spec is resolved only in the environments its
	 * condition holds in. By default every condition holds everywhere.
	 */
	conditionHolds(_condition: string, _environment: string | undefined): boolean {
		return true;
	}

	/**
	 * The versions every one of `selectors` admits together, best first, as an
	 * installation that holds one version reads several dependencies on one
	 * package. `selection.all` is set.
	 *
	 * By default, the versions `selectVersions` selects for each selector on its
	 * own, intersected. An ecosystem whose rules read a set of selectors other
	 * than each alone, such as a prerelease admitted by one clause for the
	 * whole set, answers for the set.
	 */
	sharedVersions(
		packument: Packument<EdgeMetadata, PackageMetadata>,
		selectors: ReadonlyArray<Selector>,
		selection: VersionSelection,
	): ReadonlyArray<string> {
		let common: ReadonlyArray<string> | undefined;
		for (const selector of selectors) {
			const selected = this.selectVersions(packument, selector, selection);
			const versions = Result.isSuccess(selected) ? selected.success : [];
			common =
				common === undefined
					? versions
					: common.filter((version) => versions.includes(version));
		}
		return (common ?? []).toSorted((a, b) => this.compareVersions(b, a));
	}

	/**
	 * Whether a spec with this selector names `version` of its package, as
	 * `--force-spec` asks. By default, only an exact selector of that version does.
	 */
	namesVersion(selector: Selector, version: string): boolean {
		return selector._tag === "Exact" && selector.version === version;
	}

	/**
	 * The files of a version to read its dependencies from in `environment`, in
	 * the order to try them. `environment` is one of `environments()`, or
	 * `undefined` where the version is walked for no one environment. The
	 * engine asks the registry for each in turn, and the first it can read
	 * gives the version's edges there. A version none of them describes is
	 * walked with no edges, and the run warns about it.
	 */
	abstract metadataFiles(
		manifest: PackageManifest<EdgeMetadata, PackageMetadata>,
		environment: string | undefined,
	): ReadonlyArray<PackageDist>;

	/**
	 * The files of a version that a bundle holds. `environments` are the ones
	 * of `environments()` the version was resolved in, or `[undefined]` where
	 * it was resolved for no one environment. A lockfile's package is resolved
	 * in each environment whose edges reach it. By default every file. When
	 * none is kept and `filesRefused` gives no reason, the bundle holds every
	 * file and the run warns, so a version is never bundled without one.
	 */
	bundledFiles(
		manifest: PackageManifest<EdgeMetadata, PackageMetadata>,
		_environments: ReadonlyArray<string | undefined>,
	): ReadonlyArray<PackageDist> {
		return manifest.dists;
	}

	/**
	 * Why a version `bundledFiles` kept no file of must not fall back to every
	 * file, such as one pinned by hash where no file installs in
	 * `environments`, or none that does matches a pinned hash. The run then
	 * fails with `FilesRefusedError` giving the reason. By default
	 * `undefined`, which keeps the fallback.
	 */
	filesRefused(
		_manifest: PackageManifest<EdgeMetadata, PackageMetadata>,
		_environments: ReadonlyArray<string | undefined>,
	): string | undefined {
		return undefined;
	}

	/**
	 * Why the files `bundledFiles` keeps for `environments` leave a version
	 * short of one of them, such as one where only a kind of file the run's
	 * options leave out installs. The run then fails with `FilesMissingError`
	 * giving the reason. By default `undefined`.
	 */
	filesMissing(
		_manifest: PackageManifest<EdgeMetadata, PackageMetadata>,
		_environments: ReadonlyArray<string | undefined>,
	): string | undefined {
		return undefined;
	}

	/**
	 * The files of a version that are built where they are installed, each
	 * with the environments it is bundled for. `manifest.dists` are the files
	 * `bundledFiles` kept, and `environments` are as it takes them. The run
	 * asks the registry's `buildRequirements` for each and warns in the words
	 * of `builtFileWarning`. By default none.
	 */
	builtFiles(
		_manifest: PackageManifest<EdgeMetadata, PackageMetadata>,
		_environments: ReadonlyArray<string | undefined>,
	): ReadonlyArray<BuiltFile> {
		return [];
	}

	/**
	 * The warning for a file `builtFiles` named. `printed` is its package as
	 * the run prints it, and `requirements` what the registry read of what
	 * building it needs.
	 */
	builtFileWarning(
		printed: string,
		_manifest: PackageManifest<EdgeMetadata, PackageMetadata>,
		file: BuiltFile,
		requirements: BuildRequirements,
	): string {
		const needs =
			requirements._tag === "Read"
				? requirements.requirements.join(", ")
				: `unknown (${requirements.reason})`;
		return `${file.dist.filename} of ${printed} is built when it is installed. What building it needs is not bundled: ${needs}.`;
	}

	/**
	 * Whether this run follows an edge. One it does not follow is never
	 * resolved. `features` are the ones the edge's package was asked for with,
	 * by a spec or by the edge that reached it. A package asked for with other
	 * features is asked about again, with those. `environment` is the one of
	 * `environments` the walk is in, or `undefined` where the run asks whether
	 * a lockfile's edge holds in any of them.
	 */
	abstract followsEdge(
		edge: Edge<EdgeMetadata>,
		features: ReadonlyArray<string>,
		environment: string | undefined,
	): boolean;

	/**
	 * Whether a followed edge that cannot be resolved stops the walk. One that
	 * does not is warned about and skipped. `features` and `environment` are as
	 * `followsEdge` is handed them. By default, an edge that is not `optional`,
	 * whatever the features and the environment.
	 */
	requiresEdge(
		edge: Edge<EdgeMetadata>,
		_features: ReadonlyArray<string>,
		_environment: string | undefined,
	): boolean {
		return !edge.optional;
	}

	abstract edgeTarget(edge: Edge<EdgeMetadata>): EdgeTarget;

	/**
	 * Whether the package an edge led to belongs in a bundle for the platforms
	 * the run targets. `manifest` is the version the edge resolved to.
	 */
	abstract includes(
		edge: Edge<EdgeMetadata>,
		manifest: PackageManifest<EdgeMetadata, PackageMetadata>,
	): boolean;

	/**
	 * The platforms a version names that a run could be narrowed to, as
	 * `--platform` spells them: `linux-x64`, `win32`. They are the choices an
	 * interactive run offers.
	 *
	 * An empty list does not mean the version installs anywhere. A version
	 * whose constraint names no platform outright, such as "not win32", also
	 * has none to list. `includes` decides whether a version fits a target.
	 */
	abstract platformsOf(
		manifest: PackageManifest<EdgeMetadata, PackageMetadata>,
	): ReadonlyArray<string>;

	/**
	 * The platforms one file of a version is built for, as `platformsOf` spells
	 * them. A file that names one is platform-specific, and its bytes count
	 * toward the bundle's size threshold under each platform it names. By
	 * default, the platforms of its version.
	 */
	filePlatforms(
		manifest: PackageManifest<EdgeMetadata, PackageMetadata>,
		_dist: PackageDist,
	): ReadonlyArray<string> {
		return this.platformsOf(manifest);
	}

	/**
	 * An upper bound in bytes for a file whose packument gives no `size`.
	 * When the platform size threshold needs a more precise measurement, the
	 * engine can ask the registry for the actual size. By default there is no
	 * upper bound.
	 */
	sizeBound(_dist: PackageDist): number | undefined {
		return undefined;
	}

	/**
	 * Whether narrowing the run's platforms leaves out the package `edge` leads
	 * to when that package is built only for other platforms, as `includes`
	 * decides. The size threshold reads it to tell what a bundle narrowed to one
	 * platform would hold. By default no: a narrowing leaves out files, as
	 * `bundledFiles` does, and never a package.
	 */
	narrowsAlong(_edge: Edge<EdgeMetadata>): boolean {
		return false;
	}

	/**
	 * Whether a platform-specific file stays in a bundle narrowed to platforms
	 * it is not built for, so long as its package does. The size threshold
	 * counts it under every platform whose narrowing keeps the package. By
	 * default none stays.
	 */
	staysOffPlatform(
		_manifest: PackageManifest<EdgeMetadata, PackageMetadata>,
		_dist: PackageDist,
	): boolean {
		return false;
	}

	/**
	 * Return JSON data for the manifest's shared `options` object. The engine
	 * reserves `layout`, `platformThreshold`, `allVersions`, `includePrerelease`
	 * and `integrityVerified`. Registrations may share another key, such as
	 * `platforms`, if their JSON values agree. Object key order does not matter.
	 * Array order does. A reserved key or a conflict stops the run before any
	 * bundle is written.
	 *
	 * `environments` are the ones of `environments()` the run's roots of this
	 * ecosystem are bundled for, once `settleEnvironments` has left some out,
	 * or all of them where a root names none or the run has no roots.
	 */
	abstract manifestOptions(
		environments: ReadonlyArray<string | undefined>,
	): Readonly<Record<string, unknown>>;

	/**
	 * Where a file sits in a tree laid out the way this ecosystem's registries
	 * serve it: `lodash/-/lodash-4.17.21.tgz`. The separator is `/` on every
	 * host. Every layout but `flat` stores the file there.
	 */
	abstract treePath(name: string, dist: PackageDist): string;

	/**
	 * What a file is called in `flat` layout, where every file of the run sits
	 * in one directory: `@types-node@20.0.0.tgz`. It holds no separator.
	 */
	abstract flatFileName(name: string, version: string, dist: PackageDist): string;

	/**
	 * A package at one version, written so it is safe as a file name:
	 * `@types-node@20.0.0`. It holds no separator and no extension. `per-spec`
	 * layout names a root's archive with it.
	 */
	abstract fileSafeName(name: string, version: string): string;

	/**
	 * The files a tree of `manifests` needs beside their files for an installer
	 * to find them, such as an index with relative links. Every layout but
	 * `flat` writes them. None by default.
	 */
	indexFiles(
		_manifests: ReadonlyArray<PackageManifest<EdgeMetadata, PackageMetadata>>,
	): ReadonlyArray<IndexFile> {
		return [];
	}

	/**
	 * This ecosystem's part of the import guide, for a bundle in `layout`
	 * holding `packageCount` of its packages. `directory` is where the bundle
	 * keeps them, as a path from its root, when that is not the root itself:
	 * `pypi` in a bundle that also holds another ecosystem's packages.
	 * When supplied, `fileReport` names the bundle-root file listing paths
	 * and verification results in place of the v2 manifest.
	 */
	abstract importGuide(
		layout: Layout,
		packageCount: number,
		directory?: string,
		fileReport?: string,
	): ImportGuideSection;

	/**
	 * This ecosystem's part of a file's entry in a bundle's manifest: what it
	 * records about the file, under the keys it writes them as. The engine
	 * writes `filename`, `path`, `url` and `bytes` itself and ignores those keys
	 * here.
	 */
	abstract manifestEntry(dist: PackageDist): Readonly<Record<string, unknown>>;
}
