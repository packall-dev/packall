import type * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { PlatformError } from "effect/PlatformError";
import type { Scope } from "effect/Scope";

import type { Archiver } from "./archive.js";
import { createArchive } from "./archive.js";
import {
	checkAliases,
	checkDestinations,
	checkOutputTree,
	checkRelative,
	checkStagedFiles,
} from "./destinations.js";
import { downloadAll } from "./download.js";
import { ecosystemOf, formatPackage, specEcosystem } from "./ecosystem/ecosystems.js";
import { ArtifactKind } from "./enums/artifact-kind.js";
import { Layout } from "./enums/layout.js";
import { OutputProblem } from "./enums/output-problem.js";
import { Phase } from "./enums/phase.js";
import type { BundlerError } from "./errors.js";
import { OutputError } from "./errors.js";
import type { StagedFile, Inventory } from "./inventory.js";
import { captureDistributions, planInventories } from "./inventory.js";
import type { PlacedGuideSection } from "./layout.js";
import {
	bundlePath,
	FILE_REPORT,
	importGuide,
	indexFiles,
	MANIFEST_FILE,
	nestsByEcosystem,
	perSpecArchiveName,
	README_FILE,
	singleArchiveName,
} from "./layout.js";
import type { LockedResolveOptions, LockedInput } from "./locked-resolve.js";
import { resolveLocks } from "./locked-resolve.js";
import type { LockedTree } from "./lockfile/types.js";
import {
	manifestOptions,
	prepareManifest,
	projectedManifest,
	serializeManifest,
} from "./manifest.js";
import type { CheckExtension } from "./manifest.js";
import { withPlatformFiles } from "./measure.js";
import type { BundleOptions } from "./options.js";
import * as Progress from "./progress.js";
import { projectInventories, groupTargets, checkProjection } from "./projection.js";
import type { ProjectedPackage } from "./projection.js";
import type { Registries, Registry } from "./registry.js";
import { registryFor } from "./registry.js";
import type { PackageKey, Resolution, ResolvedPackage } from "./resolve.js";
import { environmentsForVersion, indexPackages, keyOf, resolve } from "./resolve.js";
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

/**
 * `unverified` lists each package once if any downloaded file has no checksums
 * or only unsupported algorithms. `unverifiedFiles` counts those files per
 * package. Both fields report checksum availability even when `verifyIntegrity`
 * is off. A dry run leaves both empty.
 */
export type BundleResult = {
	readonly resolution: Resolution;
	readonly artifacts: ReadonlyArray<BundleArtifact>;
	/** Total bytes downloaded from the registry. */
	readonly downloadedBytes: number;
	/**
	 * Each package appears once if any downloaded file lacks a checksum under
	 * a supported algorithm. Turning off `verifyIntegrity` leaves this list unchanged.
	 */
	readonly unverified: ReadonlyArray<PackageKey>;
	/** Number of downloaded files without a supported checksum per package in `unverified`. */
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
	/** Producer recorded in the bundle. Defaults to `packall`.
	 * @since next
	 */
	readonly toolName?: string | undefined;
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
const perSpecTargets = (resolution: Resolution) =>
	groupTargets(
		resolution.roots.map((root, id) => ({
			id,
			registration: root.ecosystem,
			targets: root.versions.map((version) => ({
				name: root.spec.name,
				version,
				members: root.closures.get(version) ?? [],
			})),
		})),
	);

/** Computes the plan summary for a resolution. */
export const summarize = (resolution: Resolution): PlanSummary => {
	let perSpecArchives = 0;
	let perSpecEntries = 0;
	for (const { members } of perSpecTargets(resolution)) {
		perSpecArchives += 1;
		perSpecEntries += members.size;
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
	planWithLocks(
		[
			{
				ecosystem: options.ecosystems.default.id,
				lockfile,
				declared: options.declared,
				resolvesFresh: options.resolvesFresh,
			},
		],
		options,
	);

/**
 * Pass at most one lock per registered ecosystem. Fresh specs share the
 * pinned registry answers and the combined plan has one size threshold.
 * @since next
 */
export const planWithLocks = (
	locks: readonly LockedInput[],
	options: BundleOptions & Pick<LockedResolveOptions, "specs">,
): Effect.Effect<Resolution, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const owners = locks.map((lock) => lock.ecosystem);
		if (new Set(owners).size !== locks.length)
			return yield* Effect.die(new TypeError("Duplicate lockfile owner"));
		yield* preflight([
			...owners,
			...(options.specs ?? []).map((spec) => specEcosystem(spec, options.ecosystems)),
		]);
		return yield* withPlatformFiles(yield* resolveLocks(locks, options), options);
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

const plannedArchive = (
	ecosystem: string,
	name: string,
	version: string,
	options: BundleContext,
) => ({
	file: perSpecArchiveName({ ecosystem, name, version }, options.ecosystems),
	ecosystem,
	name,
	version,
});

const metadataFiles = [MANIFEST_FILE, README_FILE];

const keepsMetadata = (options: BundleContext, file: string) =>
	(options.layout === Layout.Dir || options.layout === Layout.Flat) &&
	options.skipExisting?.has(file) === true;

const writtenMetadata = (options: BundleContext) =>
	metadataFiles.filter((file) => !keepsMetadata(options, file));

function captureBundleContext(input: BundleContext): BundleContext {
	// BundleContext can expose policy through getters or non-enumerable fields.
	// Capture every declared option before adapters run so checks and writes agree.
	return {
		ecosystems: input.ecosystems,
		allVersions: input.allVersions,
		maxVersions: input.maxVersions,
		includePrerelease: input.includePrerelease,
		concurrency: input.concurrency,
		registryFallback: input.registryFallback,
		layout: input.layout,
		outDir: input.outDir,
		archiveName: input.archiveName,
		dryRun: input.dryRun,
		verifyIntegrity: input.verifyIntegrity,
		platformThreshold: input.platformThreshold,
		force: input.force,
		skipExisting: new Set(input.skipExisting),
		overwrite: new Set(input.overwrite),
		toolName: input.toolName,
		toolVersion: input.toolVersion,
	} satisfies Record<keyof BundleContext, unknown>;
}

/**
 * Downloads and packages an already-computed resolution.
 *
 * Everything from here on touches the disk, and all of it happens inside
 * `Effect.scoped` — so the staging tree's lifetime is exactly this call,
 * including when it fails partway through or the user hits Ctrl-C.
 */
export const bundleResolved = (
	resolution: Resolution,
	input: BundleContext,
): Effect.Effect<BundleResult, BundlerError | PlatformError, BundleEnv> =>
	Effect.gen(function* () {
		const options = captureBundleContext(input);
		// New packages would invalidate the manifest the caller chose to keep.
		const skip = options.dryRun || keepsMetadata(options, MANIFEST_FILE);
		const path = yield* Path.Path;
		const outputPlan = skip
			? undefined
			: yield* Effect.try({
					try: () => projectBundle(resolution, options, path.sep === "\\"),
					catch: (cause) =>
						cause instanceof OutputError
							? cause
							: new OutputError(options.outDir, "invalid bundle inventory", {
									cause,
								}),
				});
		if (outputPlan === undefined || outputPlan.views.length === 0) {
			return {
				resolution,
				artifacts: [],
				downloadedBytes: 0,
				unverified: [],
				unverifiedFiles: new Map(),
				dryRun: options.dryRun,
			};
		}
		return yield* Effect.scoped(runBundle(options, outputPlan));
	});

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
	return perSpecTargets(resolution).map(({ registration, name, version }) =>
		plannedArchive(registration, name, version, options),
	);
};

/**
 * The entries a run writes under `outDir`, sorted, known before anything is
 * downloaded. The default is the top level. Pass `"recursive"` to include
 * nested directories, payloads and generated indexes. Directory names end
 * in `/`. The list omits archives and metadata files kept by
 * `options.skipExisting`. Keeping the manifest under `dir` or `flat` leaves
 * the list empty.
 *
 * In a run that holds more than one ecosystem, `dir` and `flat` write a
 * directory for each, `single` one archive holding those directories, and
 * `per-spec` an archive for each root, side by side.
 */
export const outputEntries = (
	resolution: Resolution,
	options: BundleContext,
	depth: "top" | "recursive" = "top",
): ReadonlyArray<string> => {
	if (keepsMetadata(options, MANIFEST_FILE)) return [];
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
		let slash = path.indexOf("/");
		while (slash !== -1) {
			entries.add(path.slice(0, slash + 1));
			if (depth === "top") break;
			slash = path.indexOf("/", slash + 1);
		}
		if (slash === -1) entries.add(path);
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

type OutputView = {
	readonly archive?: string;
	readonly spec?: string;
	readonly version?: string;
	readonly resolution: Resolution;
	readonly packages: readonly ProjectedPackage[];
	readonly indexes: ReturnType<typeof indexFiles>;
	readonly paths: readonly string[];
};

type OutputPlan = {
	readonly resolution: Resolution;
	readonly otherReport?: string;
	readonly inventories: readonly Inventory[];
	readonly views: readonly OutputView[];
	readonly outputs: readonly PlannedOutput[];
};

export type OutputChecks = {
	readonly checkExtension?: CheckExtension;
	readonly check: (text: string) => void;
	readonly checkManifest: (json: string) => void;
};

export function checkView(
	checks: OutputChecks | undefined,
	view: Pick<OutputView, "archive" | "paths" | "indexes">,
) {
	if (!checks) return;
	if (view.archive) checks.check(view.archive);
	for (const file of view.paths) checks.check(file);
	for (const index of view.indexes) checks.check(index.contents);
}

const orderPackages = (
	packages: readonly ProjectedPackage[],
	resolution: Resolution,
	index: ReturnType<typeof indexPackages>,
	union: boolean,
	outDir: string,
) => {
	// The union follows resolution order, even if the first request named
	// a different ecosystem. Each archive follows its own closure order.
	if (!union) {
		const included = packages.map(({ instance }) => {
			const pkg = index.get(instance.id);
			if (pkg === undefined) throw new OutputError(outDir, "unknown projected package");
			return pkg;
		});
		return { included, ordered: packages };
	}
	const included = resolution.packages;
	const projected = new Map(packages.map((pkg) => [pkg.instance.id, pkg]));
	const ordered = included.map((pkg) => {
		const entry = projected.get(keyOf(pkg));
		if (entry === undefined) throw new OutputError(outDir, "missing projected package");
		return entry;
	});

	return { included, ordered };
};

type Projection = ReturnType<typeof projectInventories>[number];

const selectRoot = (
	resolution: Resolution,
	target: Projection["target"],
	requestSpecs: ReadonlyMap<number, string>,
	ecosystems: BundleContext["ecosystems"],
) => {
	if (target === undefined) return { roots: resolution.roots };
	const { requestIds, version, members, registration } = target;
	const contributors = requestIds.flatMap((id) => resolution.roots[id] ?? []);
	const [first] = contributors;
	if (first === undefined || contributors.length !== requestIds.length)
		throw new OutputError("inventory", "missing root");
	const environments = environmentsForVersion(
		contributors,
		version,
		ecosystemOf(registration, ecosystems),
	);
	return {
		spec: requestSpecs.get(requestIds[0]),
		version,
		roots: [{ ...first, versions: [version], closure: [...members], environments }],
	};
};

const archiveFor = (
	target: Projection["target"],
	outputs: PlannedOutput[],
	options: BundleContext,
) => {
	if (target === undefined)
		return options.layout === Layout.Single ? outputs[0]?.file : undefined;
	const planned = plannedArchive(target.registration, target.name, target.version, options);
	outputs.push(planned);
	return planned.file;
};

const projectBundle = (input: Resolution, options: BundleContext, windows: boolean): OutputPlan => {
	const resolution = captureDistributions(input);
	const inventories = planInventories(resolution, options.ecosystems);
	const projections = projectInventories(inventories, options.layout, true);
	const index = indexPackages(resolution);
	const requestSpecs = new Map(
		inventories.flatMap(({ requests }) =>
			requests.map((request) => [request.id, request.spec] as const),
		),
	);
	const outputs: PlannedOutput[] =
		options.layout === Layout.PerSpec ? [] : [...plannedOutputs(resolution, options)];
	const views: OutputView[] = [];
	for (const { target, packages, files } of projections) {
		const archive = archiveFor(target, outputs, options);
		if (archive !== undefined) {
			checkRelative(archive, true, windows);
			if (options.skipExisting?.has(archive)) continue;
		}

		const { included, ordered } = orderPackages(
			packages,
			resolution,
			index,
			target === undefined,
			options.outDir,
		);
		if (options.layout === Layout.Flat) assertDistinctFlatNames(ordered, options);
		const indexes =
			options.layout === Layout.Flat ? [] : indexFiles(included, options.ecosystems);
		const paths = checkProjection(files, indexes, windows);
		const { roots, spec, version } = selectRoot(
			resolution,
			target,
			requestSpecs,
			options.ecosystems,
		);
		views.push({
			archive,
			spec,
			version,
			resolution: { ...resolution, roots, packages: included },
			packages: ordered,
			indexes,
			paths,
		});
	}
	assertDistinctOutputs(outputs, options);
	return { resolution, inventories, views, outputs };
};

function guardDestinations(projected: OutputPlan, options: BundleContext): OutputPlan {
	if (options.layout !== Layout.Dir && options.layout !== Layout.Flat) return projected;
	for (const file of options.skipExisting ?? []) {
		if (!metadataFiles.includes(file))
			throw new OutputError(options.outDir, "cannot skip individual payloads or indexes");
	}
	return {
		...projected,
		otherReport: FILE_REPORT,
		outputs: projected.views.flatMap((view) => view.paths.map((file) => ({ file }))),
	};
}

/**
 * Checks the manifest evidence, layout and names without touching storage.
 * Run the returned write effect to download and publish this exact projection.
 * A host may reject generated text by throwing from a check. Checks see paths,
 * indexes, import guides, individual plugin fields before merging, and
 * serialized manifests before any output is published.
 * For directory and flat layouts, only the manifest and import guide can
 * appear in `skipExisting`. The payloads and indexes are written together.
 * Preparation captures the skip and overwrite decisions for this write.
 * @since next
 */
export function prepareResolved(
	resolution: Resolution,
	input: BundleContext,
	windows = false,
	checks?: OutputChecks,
) {
	const options = captureBundleContext(input);
	const projected = projectBundle(resolution, options, windows);
	for (const view of projected.views) {
		checkDestinations([...view.paths, FILE_REPORT], windows);
		checkView(checks, view);
	}
	// The CLI asks about metadata. Headless callers choose one overwrite
	// policy for every destination, including generated indexes.
	const output = guardDestinations(projected, options);
	const files = output.views.flatMap(({ archive, packages }) =>
		packages.flatMap(({ registration, files: references }) =>
			references.map(({ path }) => ({ registration, path, archive })),
		),
	);
	const write =
		options.dryRun || keepsMetadata(options, MANIFEST_FILE) || !output.views.length
			? Effect.succeed([])
			: Effect.scoped(runBundle(options, output, checks)).pipe(
					Effect.map(({ artifacts }) => artifacts.map(({ path }) => path)),
				);
	return { files, write };
}

const runBundle = (
	options: BundleContext,
	outputPlan: OutputPlan,
	checks?: OutputChecks,
): Effect.Effect<BundleResult, BundlerError | PlatformError, BundleEnv | Scope> =>
	Effect.gen(function* () {
		const { resolution } = outputPlan;
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		// A bad option in the last archive must stop the run before the first download.
		const views = yield* Effect.try({
			try: () =>
				outputPlan.views
					.map((view) => ({
						view,
						report: prepareManifest(
							view.resolution,
							options.ecosystems,
							view.packages,
							checks?.checkExtension,
						),
					}))
					.map(({ view, report }) => ({
						view,
						report,
						manifestOptions: manifestOptions(
							view.resolution,
							options,
							checks?.checkExtension,
						),
					})),
			catch: (cause) =>
				cause instanceof OutputError && !checks
					? cause
					: new OutputError(options.outDir, "invalid manifest options"),
		});
		yield* prepareOutputDir(outputPlan, options);

		// Closing the scope removes every download and output tree on failure
		// or interruption, including interruption during an alias probe.
		const staging = yield* fs.makeTempDirectoryScoped({ prefix: "packall-" });
		for (const view of outputPlan.views) yield* checkAliases(staging, view.paths);
		const packagesDir = path.join(staging, "packages");
		yield* fs.makeDirectory(packagesDir, { recursive: true });
		const report = yield* downloadAll(resolution.packages, packagesDir, {
			concurrency: options.concurrency,
			verifyIntegrity: options.verifyIntegrity,
			ecosystems: options.ecosystems,
			plans: outputPlan.inventories,
		});

		yield* Progress.emit({ _tag: "PhaseStarted", phase: Phase.Archive });
		yield* checkStagedFiles(staging, report.staged.values());
		const registries = yield* manifestRegistries(resolution, options);
		// Check all generated text before publishing the first archive. Use the
		// checked bytes even when a plugin would return different text on a second call.
		const checked =
			checks &&
			(yield* Effect.try({
				try: () =>
					views.map((view) => {
						const text = metadataFor(view, options, report.staged, registries, checks);
						checks.checkManifest(text.manifest);
						return text;
					}),
				catch: () => new OutputError(options.outDir, "invalid generated metadata"),
			}));
		const artifacts: BundleArtifact[] = [];
		yield* fs.makeDirectory(options.outDir, { recursive: true }).pipe(
			Effect.mapError(
				(cause) =>
					new OutputError(options.outDir, "could not create output directory", {
						cause,
					}),
			),
		);
		for (const [i, prepared] of views.entries()) {
			const dir = path.join(staging, "roots", String(i));
			const text = checked?.[i] ?? metadataFor(prepared, options, report.staged, registries);
			artifacts.push(...(yield* emit(prepared.view, options, dir, report.staged, text)));
		}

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

const writeContents = (
	view: OutputView,
	options: BundleContext,
	dir: string,
	staged: ReadonlyMap<string, StagedFile>,
) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const flat: BundleArtifact[] = [];
		for (const pkg of view.packages) {
			for (const { payload, path: relative } of pkg.files) {
				const file = staged.get(payload.id);
				if (file === undefined)
					return yield* Effect.fail(new OutputError(dir, "missing staged file"));
				const parts = relative.split("/");
				const target = path.join(dir, ...parts);
				yield* fs.makeDirectory(path.dirname(target), { recursive: true });
				yield* linkOrCopy(file.path, target);
				if (options.layout === Layout.Flat) {
					flat.push({
						kind: ArtifactKind.Archive,
						path: path.join(options.outDir, ...parts),
						bytes: file.bytes,
						packageCount: 1,
					});
				}
			}
		}
		for (const file of view.indexes) {
			const target = path.join(dir, ...file.path.split("/"));
			yield* fs.makeDirectory(path.dirname(target), { recursive: true });
			yield* fs.writeFileString(target, file.contents, { flag: "wx" });
		}

		return flat;
	});

function metadataFor(
	prepared: {
		readonly view: OutputView;
		readonly report: ReturnType<typeof prepareManifest>;
		readonly manifestOptions: ReturnType<typeof manifestOptions>;
	},
	options: BundleContext,
	staged: ReadonlyMap<string, StagedFile>,
	registries: ReadonlyMap<string, string>,
	checks?: OutputChecks,
) {
	const createdAt = new Date();
	const manifest = projectedManifest(
		{ registries, toolName: options.toolName, toolVersion: options.toolVersion, createdAt },
		prepared.report,
		prepared.manifestOptions,
		staged,
	);
	const sections = keepsMetadata(options, README_FILE)
		? undefined
		: guideSections(prepared.view.resolution.packages, options);
	// The rendered guide also contains host text, including the current date.
	if (checks && sections) {
		for (const section of sections) {
			checks.check(section.contents);
			checks.check(section.instructions);
		}
	}
	const guide =
		sections &&
		importGuide({
			sections,
			createdAt: createdAt.toISOString(),
			toolName: options.toolName,
			toolVersion: options.toolVersion,
		});
	return { manifest: serializeManifest(manifest), guide, bytes: manifest.totals.bytes };
}

const emit = (
	view: OutputView,
	options: BundleContext,
	dir: string,
	staged: ReadonlyMap<string, StagedFile>,
	text: ReturnType<typeof metadataFor>,
): Effect.Effect<
	readonly BundleArtifact[],
	BundlerError | PlatformError,
	FileSystem.FileSystem | Path.Path | Progress.Progress | Archiver
> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		yield* fs.makeDirectory(dir, { recursive: true });

		const flat = yield* writeContents(view, options, dir, staged);
		yield* fs.writeFileString(path.join(dir, MANIFEST_FILE), text.manifest, {
			flag: "wx",
		});
		if (text.guide !== undefined) {
			yield* fs.writeFileString(path.join(dir, README_FILE), text.guide, { flag: "wx" });
		}

		const packageCount = view.packages.length;
		if (view.archive !== undefined) {
			const result = yield* createArchive({
				cwd: dir,
				entries: yield* topLevelEntries(dir),
				outPath: path.join(options.outDir, view.archive),
			});
			return [
				{
					kind: ArtifactKind.Archive,
					path: result.path,
					bytes: result.bytes,
					packageCount,
					...(view.spec === undefined ? {} : { spec: view.spec, version: view.version }),
				},
			];
		}

		// Copying also works when staging and the output are on different devices.
		yield* fs
			.copy(dir, options.outDir, { overwrite: true })
			.pipe(
				Effect.mapError(
					(cause) =>
						new OutputError(options.outDir, "could not write output tree", { cause }),
				),
			);
		if (options.layout === Layout.Dir) {
			return [
				{
					kind: ArtifactKind.Directory,
					path: options.outDir,
					bytes: text.bytes,
					packageCount,
				},
			];
		}
		for (const file of writtenMetadata(options)) {
			const info = yield* fs.stat(path.join(dir, file));
			flat.push({
				kind: ArtifactKind.File,
				path: path.join(options.outDir, file),
				bytes: Number(info.size),
				packageCount: 0,
			});
		}
		return flat;
	});

/**
 * Hard-links a file, falling back to a copy.
 *
 * Hard links make `per-spec` layout nearly free in the staging tree. They fail
 * across devices and on some Windows configurations, so the copy fallback is
 * not optional.
 */
export const linkOrCopy = (
	source: string,
	target: string,
): Effect.Effect<void, PlatformError, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		yield* fs
			.link(source, target)
			.pipe(
				Effect.catch((error) =>
					error.reason._tag === "AlreadyExists"
						? Effect.fail(error)
						: fs.copyFile(source, target),
				),
			);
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

/** Sorted top-level entries of a directory, used as the tar entry list. */
export const topLevelEntries = (
	dir: string,
): Effect.Effect<ReadonlyArray<string>, PlatformError, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const entries = yield* fs.readDirectory(dir);
		return entries.toSorted();
	});

const assertDistinctFlatNames = (packages: readonly ProjectedPackage[], options: BundleContext) =>
	assertDistinctNames(
		packages.flatMap(({ registration, instance, files }) => {
			const owner = formatPackage(
				{ ecosystem: registration, name: instance.name, version: instance.version },
				options.ecosystems,
			);
			return files.map(({ path }) => ({ file: path, owner }));
		}),
		options,
		(described) =>
			`two packages want the same file name — ${described}. \`flat\` layout has ` +
			`only the file name to tell them apart. Use --layout dir to preserve registry paths.`,
	);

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
const assertDistinctOutputs = (outputs: readonly PlannedOutput[], options: BundleContext) =>
	assertDistinctNames(
		outputs.map(({ file, ecosystem, name, version }) => ({
			file,
			owner:
				ecosystem === undefined || name === undefined || version === undefined
					? file
					: formatPackage({ ecosystem, name, version }, options.ecosystems),
		})),
		options,
		(described) =>
			`two packages want the same archive name — ${described}. Use --layout ` +
			`single, or bundle them into separate --out directories.`,
	);

const assertDistinctNames = (
	names: readonly { file: string; owner: string }[],
	options: BundleContext,
	describe: (collisions: string) => string,
): void => {
	const owners = new Map<string, string[]>();
	for (const { file, owner } of names) {
		const claimed = owners.get(file);
		if (claimed === undefined) owners.set(file, [owner]);
		else claimed.push(owner);
	}
	const collisions = [...owners].flatMap(([file, specs]) =>
		specs.length > 1 ? `${specs.join(" and ")} would both be ${file}` : [],
	);
	if (collisions.length > 0) {
		throw new OutputError(options.outDir, describe(collisions.join("; ")), {
			problem: OutputProblem.NameConflict,
		});
	}
};

const checkDirectoryReports = (outDir: string, paths: readonly string[], otherReport?: string) =>
	Effect.gen(function* () {
		if (!otherReport) return yield* checkAliases(outDir, paths);
		yield* checkAliases(outDir, [...paths, otherReport]);
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		// Replacing planned files would leave a stale report for the other
		// format. Never delete that report or let it describe new payloads.
		if (yield* fs.exists(path.join(outDir, otherReport)))
			return yield* Effect.fail(new OutputError(outDir, "another bundle report is present"));
	});

/**
 * Checks for incompatible report formats and accidental overwrites.
 *
 * The guard is on the *files this run writes*, not on whether the directory has
 * anything in it. An output directory accumulating bundles is the normal way to
 * use this — bundling `esbuild` into an `out/` that already holds `tsdown` is
 * not a conflict, and refusing it made `--out` a single-use directory and the
 * default `.` unusable.
 *
 * Checked before anything is downloaded. Discovering the collision *after* a
 * twenty-minute download would be a uniquely irritating way to fail — which is
 * why the entire plan is checked before staging.
 */
export const prepareOutputDir = (
	outputPlan: {
		views: readonly Pick<OutputView, "paths">[];
		outputs: readonly PlannedOutput[];
		otherReport?: string;
	},
	options: Pick<BundleOptions, "layout" | "outDir" | "force" | "skipExisting" | "overwrite">,
): Effect.Effect<void, OutputError | PlatformError, FileSystem.FileSystem | Path.Path> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const path = yield* Path.Path;
		const outDir = options.outDir;

		const tree = options.layout === Layout.Dir || options.layout === Layout.Flat;
		const paths = tree
			? outputPlan.views.flatMap((view) => view.paths)
			: outputPlan.outputs.map(({ file }) => file);
		if (path.sep === "\\") {
			yield* Effect.try({
				try: () => {
					for (const file of paths) checkRelative(file, !tree, true);
					for (const view of outputPlan.views)
						for (const file of view.paths) checkRelative(file, false, true);
				},
				catch: () => new OutputError(outDir, "invalid Windows destination"),
			});
		}
		// Tree payloads and indexes are copied together. Only the import
		// guide can be omitted from a tree that reaches this point.
		const writes = (file: string) =>
			(tree && file !== README_FILE) || !options.skipExisting?.has(file);
		yield* checkOutputTree(outDir, paths.filter(writes));
		yield* checkDirectoryReports(outDir, paths, tree ? outputPlan.otherReport : undefined);
		if (options.force) return;
		const clashes: Array<string> = [];
		const guarded = outputPlan.outputs.filter(
			({ file }) => writes(file) && !options.overwrite?.has(file),
		);
		for (const planned of guarded) {
			const exists = yield* fs.exists(path.join(outDir, planned.file));
			if (exists) clashes.push(planned.file);
		}

		if (clashes.length > 0) {
			return yield* Effect.fail(overwriteError(outDir, clashes));
		}
	});

const overwriteError = (outDir: string, clashes: string[]) =>
	new OutputError(
		outDir,
		`would overwrite ${clashes.length} existing file${clashes.length === 1 ? "" : "s"} ` +
			`(${clashes.slice(0, 3).join(", ")}${clashes.length > 3 ? ", …" : ""}). ` +
			`Pass --force true to replace ${clashes.length === 1 ? "it" : "them"}, or choose a different --out.`,
		{ problem: OutputProblem.Exists, existing: clashes },
	);
