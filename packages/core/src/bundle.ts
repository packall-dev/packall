import type * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import type { Scope } from "effect/Scope";

import type { Archiver } from "./archive.js";
import { createArchive } from "./archive.js";
import { downloadAll } from "./download.js";
import { ecosystemOf, formatPackage, formatSpec, specEcosystem } from "./ecosystem/ecosystems.js";
import { ArtifactKind } from "./enums/artifact-kind.js";
import { Layout } from "./enums/layout.js";
import { OutputProblem } from "./enums/output-problem.js";
import { Phase } from "./enums/phase.js";
import type { BundlerError } from "./errors.js";
import { OutputError } from "./errors.js";
import type { PlacedGuideSection } from "./layout.js";
import {
	bundlePath,
	importGuide,
	indexFiles,
	MANIFEST_FILE,
	nestsByEcosystem,
	perSpecArchiveName,
	README_FILE,
	singleArchiveName,
	treePath,
} from "./layout.js";
import type { LockedResolveOptions } from "./locked-resolve.js";
import { resolveLocked } from "./locked-resolve.js";
import type { LockedTree } from "./lockfile/types.js";
import { buildManifest, serializeManifest } from "./manifest.js";
import { withPlatformFiles } from "./measure.js";
import type { BundleOptions } from "./options.js";
import * as Progress from "./progress.js";
import type { Registries, Registry } from "./registry.js";
import { registryFor } from "./registry.js";
import type { PackageKey, Resolution, ResolvedPackage, RootResolution } from "./resolve.js";
import { indexPackages, keyOf, packageKey, resolve } from "./resolve.js";
import type { PackageSpec } from "./spec.js";

/** One thing written to the output directory. */
export type BundleArtifact = {
	readonly kind: ArtifactKind;
	readonly path: string;
	readonly bytes: number;
	readonly packageCount: number;
	/** Which spec this artifact covers. Only `per-spec` sets it. */
	readonly spec?: string | undefined;
	readonly version?: string | undefined;
};

/** The outcome of a bundle run. */
export type BundleResult = {
	readonly resolution: Resolution;
	readonly artifacts: ReadonlyArray<BundleArtifact>;
	/** Total bytes downloaded from the registry. */
	readonly downloadedBytes: number;
	/**
	 * Keys of the packages with a file whose `hashes` is empty. A file with
	 * only checksums the engine cannot compute is not counted.
	 */
	readonly unverified: ReadonlyArray<PackageKey>;
	/** How many files of each package in `unverified` have an empty `hashes`. */
	readonly unverifiedFiles: ReadonlyMap<PackageKey, number>;
	/**
	 * Bytes on disk of each package's files, by package key, in the order of
	 * its `dists`. Absent from a dry run, which downloads nothing.
	 */
	readonly sizes?: ReadonlyMap<PackageKey, ReadonlyArray<number>> | undefined;
	readonly dryRun: boolean;
};

/** Everything `bundle` needs beyond the user-facing options. */
export type BundleContext = BundleOptions & {
	/** Recorded in the manifest so a bundle can be traced to the tool that built it. */
	readonly toolVersion: string;
};

/**
 * A summary of what a resolution would produce, for deciding whether the
 * chosen layout is still the right one.
 */
export type PlanSummary = {
	/** Distinct packages in the deduplicated union. */
	readonly uniquePackages: number;
	/** How many archives `per-spec` layout would emit. */
	readonly perSpecArchives: number;
	/**
	 * Total package entries across all per-spec archives, counting shared
	 * dependencies once per archive they appear in. The gap between this and
	 * `uniquePackages` is exactly what `single` layout would save.
	 */
	readonly perSpecEntries: number;
};

/**
 * The files a run will write, known before anything is downloaded.
 *
 * `dir` and `flat` are the odd ones: they merge a package tree into `outDir`
 * rather than writing an archive. Either way a package's path is derived from
 * its name and version, so the same package at the same version is the same
 * bytes at the same path — an overlap is idempotent rather than destructive.
 * Only the two summary files are genuinely replaced, and those are the ones
 * worth guarding.
 */
export type PlannedOutput = {
	readonly file: string;
	/** The root this file belongs to, when one file corresponds to one spec. */
	readonly ecosystem?: string | undefined;
	readonly name?: string | undefined;
	readonly version?: string | undefined;
};

type BundleEnv =
	| Registries
	| Progress.Progress
	| FileSystem.FileSystem
	| Path.Path
	| Digest.Digest
	| Archiver;

type EmitInput = {
	readonly resolution: Resolution;
	readonly options: BundleContext;
	readonly packagesDir: string;
	/** Whether the run holds more than one ecosystem, so `packagesDir` keeps each one's files apart. */
	readonly nested: boolean;
	readonly report: { readonly sizes: ReadonlyMap<PackageKey, ReadonlyArray<number>> };
	/** The registry the manifest names for each ecosystem, by ecosystem id. */
	readonly registries: ReadonlyMap<string, string>;
};

/** One archive `per-spec` layout will write: a root, at one of its versions. */
type PerSpecTarget = {
	readonly root: RootResolution;
	readonly version: string;
	readonly closure: ReadonlyArray<PackageKey>;
};

/**
 * The archives `per-spec` emits — one per distinct root package version.
 *
 * Roots are *specs*, and several specs can name one package: `react`,
 * `react@latest` and `react@19.2.8` are three ways of asking for the same
 * thing, and after resolution they are indistinguishable. Without this they
 * were three archives — the same bytes, under the same file name, written over
 * each other. The run then reported three artifacts and three times the size
 * for one file on disk, and the duplication ratio it computes to decide whether
 * to ask about the layout counted them too, so the tool would offer to
 * deduplicate a bundle it had duplicated itself.
 *
 * Keyed by package rather than by the archive's file name. An ecosystem
 * rewrites a name to make a file name of it, so two packages can spell the
 * same one — and those are two different packages, which should collide
 * loudly rather than being merged here.
 *
 * The first root to name a package version labels its archive, and the archive
 * holds the closure of every root that names it. Those closures differ when a
 * lockfile pins one root and a spec resolves the other, and an archive holding
 * only the first would be short the second's dependencies.
 *
 * Roots only. The packages *inside* an archive were deduplicated by resolution
 * long before this, which is why the same closure fetched from twenty specs is
 * fetched once.
 */
const perSpecTargets = (resolution: Resolution): ReadonlyArray<PerSpecTarget> => {
	const targets = new Map<
		PackageKey,
		{
			readonly root: RootResolution;
			readonly version: string;
			readonly closure: Set<PackageKey>;
		}
	>();

	for (const root of resolution.roots) {
		for (const version of root.versions) {
			const key = packageKey(root.ecosystem, root.spec.name, version);
			const closure = root.closures.get(version) ?? [];
			const target = targets.get(key);
			if (target === undefined) {
				targets.set(key, { root, version, closure: new Set(closure) });
				continue;
			}
			for (const member of closure) target.closure.add(member);
		}
	}

	return [...targets.values()].map(({ root, version, closure }) => ({
		root,
		version,
		closure: [...closure],
	}));
};

/** Computes the plan summary for a resolution. */
export const summarize = (resolution: Resolution): PlanSummary => {
	let perSpecArchives = 0;
	let perSpecEntries = 0;
	for (const { closure } of perSpecTargets(resolution)) {
		perSpecArchives += 1;
		perSpecEntries += closure.length;
	}
	return {
		uniquePackages: resolution.packages.length,
		perSpecArchives,
		perSpecEntries,
	};
};

/** Replaces the layout on a set of options. */
export const withLayout = <T extends BundleOptions>(options: T, layout: Layout): T => ({
	...options,
	layout,
});

/**
 * Checks the registry of every ecosystem the specs name is reachable, then
 * resolves every spec.
 *
 * Split out from `bundle` so a caller can inspect the plan — how many packages,
 * how many archives — and act on it before any bytes move. The CLI uses this to
 * offer a different layout when a run turns out to be much larger than
 * expected.
 *
 * The resolution's platform-specific files are then measured against the
 * size threshold, as `options.platformThreshold` describes, and `plan` fails
 * with `PlatformThresholdError` when, even at the least they can be, they
 * exceed a threshold the run gave.
 */
export const plan = (
	specs: ReadonlyArray<PackageSpec>,
	options: BundleOptions,
): Effect.Effect<Resolution, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		yield* preflight(specs.map((spec) => specEcosystem(spec, options.ecosystems)));
		return yield* withPlatformFiles(yield* resolve(specs, options), options);
	});

/**
 * The lockfile counterpart of `plan`.
 *
 * Same preflight, same size threshold, same `Resolution` out; the difference
 * is entirely in how the package set is arrived at. Kept as a separate entry point rather than an
 * option on `plan` because the two take genuinely different inputs — a set of
 * specs to satisfy versus a graph to reproduce — and blurring that is how a
 * "pinned" run quietly starts resolving ranges again.
 *
 * `options.specs` are bundled too. They resolve apart from the lockfile, which
 * pins only its own graph.
 */
export const planLocked = (
	lockfile: LockedTree,
	options: BundleOptions & LockedResolveOptions,
): Effect.Effect<Resolution, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		// The lockfile's packages are the default ecosystem's.
		const { specs = [] } = options;
		yield* preflight([
			options.ecosystems.default.id,
			...specs.map((spec) => specEcosystem(spec, options.ecosystems)),
		]);
		return yield* withPlatformFiles(yield* resolveLocked(lockfile, options), options);
	});

/**
 * Checks the registry of each ecosystem in `ecosystems`, all at once. Two ids
 * may share a backend, which is checked once.
 */
const preflight = (
	ecosystems: ReadonlyArray<string>,
): Effect.Effect<void, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const registries = new Set<Registry.Service>();
		for (const id of new Set(ecosystems)) registries.add(yield* registryFor(id));

		yield* Progress.emit({ _tag: "PhaseStarted", phase: Phase.Preflight });
		yield* Effect.forEach(registries, (registry) => registry.preflight, {
			concurrency: "unbounded",
			discard: true,
		});
		yield* Progress.emit({ _tag: "PhaseCompleted", phase: Phase.Preflight });
	});

/**
 * Resolves, downloads and packages a set of specs.
 *
 * Under `dryRun` this stops after resolution and reports the plan — useful for
 * checking what a command *would* pull before committing to a multi-gigabyte
 * download over a slow VPN.
 */
export const bundle = (
	specs: ReadonlyArray<PackageSpec>,
	options: BundleContext,
): Effect.Effect<BundleResult, BundlerError | PlatformError, BundleEnv> =>
	Effect.gen(function* () {
		const resolution = yield* plan(specs, options);
		return yield* bundleResolved(resolution, options);
	});

/** `bundle`, pinned to a lockfile. */
export const bundleLocked = (
	lockfile: LockedTree,
	options: BundleContext & LockedResolveOptions,
): Effect.Effect<BundleResult, BundlerError | PlatformError, BundleEnv> =>
	Effect.gen(function* () {
		const resolution = yield* planLocked(lockfile, options);
		return yield* bundleResolved(resolution, options);
	});

/**
 * Downloads and packages an already-computed resolution.
 *
 * Everything from here on touches the disk, and all of it happens inside
 * `Effect.scoped` — so the staging tree's lifetime is exactly this call,
 * including when it fails partway through or the user hits Ctrl-C.
 */
export const bundleResolved = (
	resolution: Resolution,
	options: BundleContext,
): Effect.Effect<BundleResult, BundlerError | PlatformError, BundleEnv> =>
	Effect.gen(function* () {
		if (options.dryRun) {
			return {
				resolution,
				artifacts: [],
				downloadedBytes: 0,
				unverified: [],
				unverifiedFiles: new Map(),
				dryRun: true,
			};
		}
		return yield* Effect.scoped(runBundle(resolution, options));
	});

const metadataFiles = [MANIFEST_FILE, README_FILE];

const writtenMetadata = (options: BundleContext) =>
	metadataFiles.filter((file) => options.skipExisting?.has(file) !== true);

/**
 * The files a run will write.
 *
 * Computed before anything is downloaded, so a collision is reported in the
 * first second rather than after a twenty-minute transfer.
 */
export const plannedOutputs = (
	resolution: Resolution,
	options: BundleContext,
): ReadonlyArray<PlannedOutput> => {
	if (options.layout === Layout.Dir || options.layout === Layout.Flat) {
		return metadataFiles.map((file) => ({ file }));
	}
	if (options.layout === Layout.Single) {
		return [{ file: singleArchiveName(options.archiveName ?? "bundle") }];
	}
	return perSpecTargets(resolution).map(({ root, version }) => ({
		file: perSpecArchiveName(
			{ ecosystem: root.ecosystem, name: root.spec.name, version },
			options.ecosystems,
		),
		ecosystem: root.ecosystem,
		name: root.spec.name,
		version,
	}));
};

/**
 * The entries a run writes at the top of `outDir`, sorted, known before
 * anything is downloaded. A directory's name ends in `/`. The list omits
 * archives and metadata files kept by `options.skipExisting`.
 *
 * In a run that holds more than one ecosystem, `dir` and `flat` write a
 * directory for each, `single` one archive holding those directories, and
 * `per-spec` an archive for each root, side by side.
 */
export const outputEntries = (
	resolution: Resolution,
	options: BundleContext,
): ReadonlyArray<string> => {
	if (options.layout === Layout.PerSpec || options.layout === Layout.Single) {
		const files = plannedOutputs(resolution, options).map((planned) => planned.file);
		return [
			...new Set(files.filter((file) => options.skipExisting?.has(file) !== true)),
		].toSorted();
	}

	const nested = nestsByEcosystem(resolution.packages);
	const paths = resolution.packages.flatMap((pkg) =>
		pkg.manifest.dists.map((dist) =>
			bundlePath(options.layout, pkg, dist, options.ecosystems, nested),
		),
	);
	if (options.layout === Layout.Dir) {
		paths.push(...indexFiles(resolution.packages, options.ecosystems).map((file) => file.path));
	}

	const entries = new Set(writtenMetadata(options));
	for (const path of paths) {
		const slash = path.indexOf("/");
		entries.add(slash === -1 ? path : path.slice(0, slash + 1));
	}
	return [...entries].toSorted();
};

/**
 * The registry the manifest names for each ecosystem a root resolved in, in
 * root order: the first one on the list of that ecosystem's first root. A run
 * with no roots names the default ecosystem's first registry.
 */
const manifestRegistries = (
	resolution: Resolution,
	options: BundleContext,
): Effect.Effect<ReadonlyMap<string, string>, never, Registries> =>
	Effect.gen(function* () {
		const firstNames = new Map<string, string>();
		for (const root of resolution.roots) {
			if (!firstNames.has(root.ecosystem)) firstNames.set(root.ecosystem, root.spec.name);
		}
		if (firstNames.size === 0) firstNames.set(options.ecosystems.default.id, "");

		const registries = new Map<string, string>();
		for (const [ecosystem, name] of firstNames) {
			const [first] = (yield* registryFor(ecosystem)).candidates(name);
			registries.set(ecosystem, first);
		}
		return registries;
	});

const runBundle = (
	resolution: Resolution,
	options: BundleContext,
): Effect.Effect<BundleResult, BundlerError | PlatformError, BundleEnv | Scope> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;

		yield* prepareOutputDir(resolution, options);

		// Scoped, not just temporary: the scope closing — on success, on failure,
		// or on Ctrl-C — takes the whole staging tree with it, which is what keeps
		// a crashed run from leaving half a bundle beside the user's own files.
		const staging = yield* fs.makeTempDirectoryScoped({ prefix: "packall-" });
		const packagesDir = path.join(staging, "packages");
		yield* fs.makeDirectory(packagesDir, { recursive: true });

		// Staged under each ecosystem's id in a mixed run, whatever the layout,
		// so two ecosystems that serve one file name never share a path.
		const nested = nestsByEcosystem(resolution.packages);
		const report = yield* downloadAll(resolution.packages, packagesDir, {
			concurrency: options.concurrency,
			verifyIntegrity: options.verifyIntegrity,
			ecosystems: options.ecosystems,
			nested,
		});

		yield* Progress.emit({ _tag: "PhaseStarted", phase: Phase.Archive });

		const input: EmitInput = {
			resolution,
			options,
			packagesDir,
			nested,
			report,
			registries: yield* manifestRegistries(resolution, options),
		};

		const artifacts = yield* emit(input, staging);

		yield* Progress.emit({ _tag: "PhaseCompleted", phase: Phase.Archive });
		yield* Progress.emit({ _tag: "PhaseStarted", phase: Phase.Done });

		return {
			resolution,
			artifacts,
			downloadedBytes: report.totalBytes,
			unverified: report.unverified,
			unverifiedFiles: report.unverifiedFiles,
			sizes: report.sizes,
			dryRun: false,
		};
	});

/* -------------------------------------------------------------------------- */
/* Emitters                                                                   */
/* -------------------------------------------------------------------------- */

const emit = (
	input: EmitInput,
	staging: string,
): Effect.Effect<
	ReadonlyArray<BundleArtifact>,
	BundlerError | PlatformError,
	FileSystem.FileSystem | Path.Path | Progress.Progress | Archiver
> => {
	switch (input.options.layout) {
		case Layout.Single:
			return emitSingle(input);
		case Layout.Dir:
			return emitDirectory(input);
		case Layout.PerSpec:
			return emitPerSpec(input, staging);
		case Layout.Flat:
			return emitFlat(input, staging);
	}
};

/** One tarball containing the deduplicated union of every closure. */
const emitSingle = (
	input: EmitInput,
): Effect.Effect<
	ReadonlyArray<BundleArtifact>,
	BundlerError | PlatformError,
	FileSystem.FileSystem | Path.Path | Progress.Progress | Archiver
> =>
	Effect.gen(function* () {
		const path = yield* Path.Path;

		const archiveName = singleArchiveName(input.options.archiveName ?? "bundle");
		// Declined at the prompt, and it is the run's only output.
		if (input.options.skipExisting?.has(archiveName) === true) return [];

		yield* writeIndexFiles(input.packagesDir, input.resolution.packages, input.options);
		yield* writeBundleMetadata({
			dir: input.packagesDir,
			resolution: input.resolution,
			included: input.resolution.packages,
			options: input.options,
			registries: input.registries,
			sizes: input.report.sizes,
		});

		const outPath = path.join(input.options.outDir, archiveName);

		const result = yield* createArchive({
			cwd: input.packagesDir,
			entries: yield* topLevelEntries(input.packagesDir),
			outPath,
		});

		return [
			{
				kind: ArtifactKind.Archive,
				path: result.path,
				bytes: result.bytes,
				packageCount: input.resolution.packages.length,
			},
		];
	});

/**
 * Removes from a staged `dir` or `flat` tree the manifest and the import
 * guide where `options.skipExisting` keeps them, so that copying the tree into
 * `outDir` leaves the existing file alone. No other name in `skipExisting`
 * removes anything.
 */
const dropKept = (
	dir: string,
	options: BundleContext,
): Effect.Effect<void, PlatformError, FileSystem.FileSystem | Path.Path> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		for (const file of metadataFiles) {
			if (options.skipExisting?.has(file) === true) {
				yield* fs.remove(path.join(dir, file), { force: true });
			}
		}
	});

/** The raw registry-layout tree, no archive. */
const emitDirectory = (
	input: EmitInput,
): Effect.Effect<
	ReadonlyArray<BundleArtifact>,
	BundlerError | PlatformError,
	FileSystem.FileSystem | Path.Path
> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;

		yield* writeIndexFiles(input.packagesDir, input.resolution.packages, input.options);
		yield* writeBundleMetadata({
			dir: input.packagesDir,
			resolution: input.resolution,
			included: input.resolution.packages,
			options: input.options,
			registries: input.registries,
			sizes: input.report.sizes,
		});

		// The staging tree is about to be deleted with its scope, so this is a
		// real copy rather than a move — `copy` also works across devices, which
		// matters because the temp dir often lives on a different filesystem.
		yield* dropKept(input.packagesDir, input.options);
		// With every package skipped and both files kept there is nothing to write.
		if ((yield* fs.readDirectory(input.packagesDir)).length === 0) return [];
		yield* fs.copy(input.packagesDir, input.options.outDir, { overwrite: true }).pipe(
			Effect.mapError(
				(cause) =>
					new OutputError(input.options.outDir, "could not write output tree", {
						cause,
					}),
			),
		);

		const bytes = [...input.report.sizes.values()].flat().reduce((a, b) => a + b, 0);

		return [
			{
				kind: ArtifactKind.Directory,
				path: input.options.outDir,
				bytes,
				packageCount: input.resolution.packages.length,
			},
		];
	});

/**
 * The flat directory: every file side by side, no archive, no nesting.
 *
 * The files are the untouched registry ones, under the names their ecosystem
 * gives them here. `bundlePath` says why.
 */
const emitFlat = (
	input: EmitInput,
	staging: string,
): Effect.Effect<
	ReadonlyArray<BundleArtifact>,
	BundlerError | PlatformError,
	FileSystem.FileSystem | Path.Path
> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const { ecosystems } = input.options;

		// Staged and then copied rather than written straight into `outDir`, so a
		// failure partway through leaves the output directory as it was.
		const flatDir = path.join(staging, "flat");
		yield* fs.makeDirectory(flatDir, { recursive: true });

		for (const pkg of input.resolution.packages) {
			for (const dist of pkg.manifest.dists) {
				const parts = treePath(pkg, dist, ecosystems, input.nested).split("/");
				const target = path.join(
					flatDir,
					...bundlePath(Layout.Flat, pkg, dist, ecosystems, input.nested).split("/"),
				);
				if (input.nested) {
					yield* fs.makeDirectory(path.dirname(target), { recursive: true });
				}
				yield* linkOrCopy(path.join(input.packagesDir, ...parts), target);
			}
		}

		yield* writeBundleMetadata({
			dir: flatDir,
			resolution: input.resolution,
			included: input.resolution.packages,
			options: input.options,
			registries: input.registries,
			sizes: input.report.sizes,
		});

		yield* dropKept(flatDir, input.options);
		yield* fs.copy(flatDir, input.options.outDir, { overwrite: true }).pipe(
			Effect.mapError(
				(cause) =>
					new OutputError(input.options.outDir, "could not write output tree", {
						cause,
					}),
			),
		);

		// Flat reports each output file, including the manifest and import guide
		// unless the run kept the existing one.
		const tarballs: ReadonlyArray<BundleArtifact> = input.resolution.packages.flatMap((pkg) => {
			const sizes = input.report.sizes.get(keyOf(pkg));
			return pkg.manifest.dists.map((dist, index) => ({
				kind: ArtifactKind.Archive,
				path: path.join(
					input.options.outDir,
					...bundlePath(Layout.Flat, pkg, dist, ecosystems, input.nested).split("/"),
				),
				bytes: sizes?.[index] ?? 0,
				packageCount: 1,
			}));
		});

		const summaries = yield* Effect.forEach(writtenMetadata(input.options), (file) =>
			Effect.gen(function* () {
				const info = yield* fs.stat(path.join(flatDir, file));
				return {
					kind: ArtifactKind.File,
					path: path.join(input.options.outDir, file),
					bytes: Number(info.size),
					packageCount: 0,
				} satisfies BundleArtifact;
			}),
		);

		return [...tarballs, ...summaries];
	});

/**
 * One tarball per resolved root *version*.
 *
 * Under `--all-versions react@^18` this produces `react-18.0.0.tgz`,
 * `react-18.1.0.tgz` and so on, each independently importable — which is the
 * whole reason to prefer this layout.
 */
const emitPerSpec = (
	input: EmitInput,
	staging: string,
): Effect.Effect<
	ReadonlyArray<BundleArtifact>,
	BundlerError | PlatformError,
	FileSystem.FileSystem | Path.Path | Progress.Progress | Archiver
> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const index = indexPackages(input.resolution);
		const { ecosystems } = input.options;
		const artifacts: Array<BundleArtifact> = [];

		let counter = 0;
		for (const { root, version, closure } of perSpecTargets(input.resolution)) {
			const archiveName = perSpecArchiveName(
				{ ecosystem: root.ecosystem, name: root.spec.name, version },
				ecosystems,
			);
			// Declined at the prompt: the existing file stays, and this archive is
			// simply never built. Skipping the staging work too, not just the write.
			if (input.options.skipExisting?.has(archiveName) === true) continue;

			const included = includedPackages(index, closure);
			// The archive keeps each ecosystem apart only when it holds more than
			// one, whatever the run's staging tree does.
			const nested = nestsByEcosystem(included);

			const rootDir = path.join(staging, "roots", String(counter++));
			yield* fs.makeDirectory(rootDir, { recursive: true });

			for (const pkg of included) {
				for (const dist of pkg.manifest.dists) {
					const source = path.join(
						input.packagesDir,
						...treePath(pkg, dist, ecosystems, input.nested).split("/"),
					);
					const target = path.join(
						rootDir,
						...treePath(pkg, dist, ecosystems, nested).split("/"),
					);
					yield* fs.makeDirectory(path.dirname(target), { recursive: true });
					yield* linkOrCopy(source, target);
				}
			}

			yield* writeIndexFiles(rootDir, included, input.options);

			yield* writeBundleMetadata({
				dir: rootDir,
				resolution: {
					...input.resolution,
					roots: [{ ...root, versions: [version], closure }],
				},
				included,
				options: input.options,
				registries: input.registries,
				sizes: input.report.sizes,
			});

			const outPath = path.join(input.options.outDir, archiveName);

			const result = yield* createArchive({
				cwd: rootDir,
				entries: yield* topLevelEntries(rootDir),
				outPath,
			});

			artifacts.push({
				kind: ArtifactKind.Archive,
				path: result.path,
				bytes: result.bytes,
				packageCount: included.length,
				spec: formatSpec(root.spec, ecosystems),
				version,
			});
		}

		return artifacts;
	});

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const includedPackages = (
	index: ReadonlyMap<PackageKey, ResolvedPackage>,
	closure: ReadonlyArray<PackageKey>,
): ReadonlyArray<ResolvedPackage> => closure.flatMap((key) => index.get(key) ?? []);

/**
 * Hard-links a file, falling back to a copy.
 *
 * Hard links make `per-spec` layout nearly free in the staging tree. They fail
 * across devices and on some Windows configurations, so the copy fallback is
 * not optional.
 */
const linkOrCopy = (
	source: string,
	target: string,
): Effect.Effect<void, PlatformError, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		yield* fs.link(source, target).pipe(Effect.catch(() => fs.copyFile(source, target)));
	});

/**
 * The import guide's sections: one from each ecosystem with a package in the
 * bundle, counting its own, and naming its directory when the bundle keeps
 * each ecosystem's apart. A bundle that holds no package has the default
 * ecosystem's.
 */
const guideSections = (
	included: ReadonlyArray<ResolvedPackage>,
	options: BundleContext,
): ReadonlyArray<PlacedGuideSection> => {
	const counts = new Map<string, number>();
	for (const pkg of included) counts.set(pkg.ecosystem, (counts.get(pkg.ecosystem) ?? 0) + 1);
	if (counts.size === 0) return [options.ecosystems.default.importGuide(options.layout, 0)];

	const nested = counts.size > 1;
	return [...counts].map(([id, count]) => {
		const directory = nested ? id : undefined;
		const section = ecosystemOf(id, options.ecosystems).importGuide(
			options.layout,
			count,
			directory,
		);
		return { contents: section.contents, instructions: section.instructions, directory };
	});
};

const writeIndexFiles = (
	dir: string,
	packages: ReadonlyArray<ResolvedPackage>,
	options: BundleContext,
): Effect.Effect<void, PlatformError, FileSystem.FileSystem | Path.Path> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		for (const file of indexFiles(packages, options.ecosystems)) {
			const target = path.join(dir, ...file.path.split("/"));
			yield* fs.makeDirectory(path.dirname(target), { recursive: true });
			yield* fs.writeFileString(target, file.contents);
		}
	});

/** Writes the manifest and import guide into a staging directory. */
const writeBundleMetadata = (input: {
	readonly dir: string;
	readonly resolution: Resolution;
	readonly included: ReadonlyArray<ResolvedPackage>;
	readonly options: BundleContext;
	readonly registries: ReadonlyMap<string, string>;
	readonly sizes: ReadonlyMap<PackageKey, ReadonlyArray<number>>;
}): Effect.Effect<void, PlatformError, FileSystem.FileSystem | Path.Path> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;

		const createdAt = new Date();
		const manifest = buildManifest({
			resolution: input.resolution,
			included: input.included,
			options: input.options,
			registries: input.registries,
			toolVersion: input.options.toolVersion,
			sizes: input.sizes,
			createdAt,
		});

		yield* fs.writeFileString(path.join(input.dir, MANIFEST_FILE), serializeManifest(manifest));
		yield* fs.writeFileString(
			path.join(input.dir, README_FILE),
			importGuide({
				sections: guideSections(input.included, input.options),
				createdAt: createdAt.toISOString(),
				toolVersion: input.options.toolVersion,
			}),
		);
	});

/** Sorted top-level entries of a directory, used as the tar entry list. */
const topLevelEntries = (
	dir: string,
): Effect.Effect<ReadonlyArray<string>, PlatformError, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const entries = yield* fs.readDirectory(dir);
		return entries.toSorted();
	});

const assertDistinctFlatNames = (
	resolution: Resolution,
	options: BundleContext,
): Effect.Effect<void, OutputError> =>
	Effect.gen(function* () {
		if (options.layout !== Layout.Flat) return;

		const nested = nestsByEcosystem(resolution.packages);
		const owners = new Map<string, Array<string>>();
		for (const pkg of resolution.packages) {
			const printed = formatPackage(pkg, options.ecosystems);
			for (const dist of pkg.manifest.dists) {
				// A mixed bundle can reuse a basename across ecosystem directories.
				const file = bundlePath(Layout.Flat, pkg, dist, options.ecosystems, nested);
				const claimed = owners.get(file);

				if (claimed === undefined) owners.set(file, [printed]);
				else claimed.push(printed);
			}
		}

		const collisions = [...owners].filter(([, packages]) => packages.length > 1);
		if (collisions.length === 0) return;

		const described = collisions
			.map(([file, packages]) => `${packages.join(" and ")} would both be ${file}`)
			.join("; ");

		return yield* Effect.fail(
			new OutputError(
				options.outDir,
				`two packages want the same file name — ${described}. \`flat\` layout has ` +
					`only the file name to tell them apart. Use --layout dir to preserve ` +
					`registry paths.`,
				{ problem: OutputProblem.NameConflict },
			),
		);
	});

/**
 * Two different packages must not want the same file name.
 *
 * An archive is named for its root, by the root's ecosystem, and a name that
 * is safe as a file name can drop what told two packages apart:
 *
 *     @a/b-c  ->  @a-b-c@1.0.0.tgz
 *     @a-b/c  ->  @a-b-c@1.0.0.tgz
 *
 * Pathological rather than plausible — it needs both packages in one run at
 * one version. It is kept anyway because of what it costs to be wrong: they
 * are *different packages*, so deduplicating them would be wrong, and writing
 * both is worse — the second lands on the first and the run reports two
 * artifacts for the one file that survived. A bundle short a package, called
 * complete, found at the far end of an air gap by somebody who cannot go and
 * fetch the missing one.
 *
 * Nothing else would catch it. The overwrite check below compares this run's
 * planned files against what is *already on disk*, and both of these are new.
 *
 * So it refuses, and names both specs. Not silently renamed: an archive whose
 * name nobody chose is a file somebody has to identify later.
 *
 * Unconditional, unlike the overwrite check: `--force` is permission to replace
 * what was already in the directory, not to let one run overwrite itself.
 */
const assertDistinctOutputs = (
	resolution: Resolution,
	options: BundleContext,
): Effect.Effect<void, OutputError> =>
	Effect.gen(function* () {
		const owners = new Map<string, Array<string>>();

		// Over `plannedOutputs` rather than the per-spec targets, so this asks
		// about the layout that is actually running. `single` writes one archive
		// and `dir` two summary files, neither of which can collide — and a check
		// that refused those would make its own advice impossible to take.
		for (const planned of plannedOutputs(resolution, options)) {
			const claimed = owners.get(planned.file);
			const spec =
				planned.ecosystem === undefined ||
				planned.name === undefined ||
				planned.version === undefined
					? planned.file
					: formatPackage(
							{
								ecosystem: planned.ecosystem,
								name: planned.name,
								version: planned.version,
							},
							options.ecosystems,
						);

			if (claimed === undefined) owners.set(planned.file, [spec]);
			else claimed.push(spec);
		}

		const collisions = [...owners].filter(([, specs]) => specs.length > 1);
		if (collisions.length === 0) return;

		const described = collisions
			.map(([file, specs]) => `${specs.join(" and ")} would both be ${file}`)
			.join("; ");

		return yield* Effect.fail(
			new OutputError(
				options.outDir,
				`two packages want the same archive name — ${described}. Use --layout ` +
					`single, or bundle them into separate --out directories.`,
				{ problem: OutputProblem.NameConflict },
			),
		);
	});

/**
 * Fails if the run would overwrite something, unless `--force`.
 *
 * The guard is on the *files this run writes*, not on whether the directory has
 * anything in it. An output directory accumulating bundles is the normal way to
 * use this — bundling `esbuild` into an `out/` that already holds `tsdown` is
 * not a conflict, and refusing it made `--out` a single-use directory and the
 * default `.` unusable.
 *
 * Checked before anything is downloaded. Discovering the collision *after* a
 * twenty-minute download would be a uniquely irritating way to fail — which is
 * also why `assertDistinctOutputs` runs from here rather than at emit time.
 */
const prepareOutputDir = (
	resolution: Resolution,
	options: BundleContext,
): Effect.Effect<void, OutputError | PlatformError, FileSystem.FileSystem | Path.Path> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const outDir = options.outDir;

		yield* assertDistinctOutputs(resolution, options);
		yield* assertDistinctFlatNames(resolution, options);

		if (!options.force) {
			const clashes: Array<string> = [];
			for (const planned of plannedOutputs(resolution, options)) {
				if (options.skipExisting?.has(planned.file) === true) continue;
				if (options.overwrite?.has(planned.file) === true) continue;
				const exists = yield* fs
					.exists(path.join(outDir, planned.file))
					.pipe(Effect.orElseSucceed(() => false));
				if (exists) clashes.push(planned.file);
			}

			if (clashes.length > 0) {
				return yield* Effect.fail(
					new OutputError(
						outDir,
						`would overwrite ${clashes.length} existing file${clashes.length === 1 ? "" : "s"} ` +
							`(${clashes.slice(0, 3).join(", ")}${clashes.length > 3 ? ", …" : ""}). ` +
							`Pass --force true to replace ${clashes.length === 1 ? "it" : "them"}, or choose a different --out.`,
						{ problem: OutputProblem.Exists, existing: clashes },
					),
				);
			}
		}

		yield* fs
			.makeDirectory(outDir, { recursive: true })
			.pipe(
				Effect.mapError(
					(cause) =>
						new OutputError(outDir, "could not create output directory", { cause }),
				),
			);
	});
