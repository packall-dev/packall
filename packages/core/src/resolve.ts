import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import type { RegistryAnswer } from "./candidates.js";
import { askRegistries, namingRegistry } from "./candidates.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf, formatPackage, formatSpec, specEcosystem } from "./ecosystem/ecosystems.js";
import { Phase } from "./enums/phase.js";
import type { BundlerError } from "./errors.js";
import type { ResolveOptions } from "./options.js";
import * as Progress from "./progress.js";
import type { Edge, FileMetadata, PackageDist, PackageManifest, Registry } from "./registry.js";
import type { Registries } from "./registry.js";
import { registryFor } from "./registry.js";
import type { PackageSpec, Selector } from "./spec.js";
import { featureKey, formatSelector } from "./spec.js";

/**
 * A single justification for including a package. `spec` and `from` are
 * written as the run prints them, prefixed only off the default ecosystem.
 * `label` is the edge's own.
 */
export type Reason =
	| { readonly _tag: "Root"; readonly spec: string }
	| { readonly _tag: "Edge"; readonly from: string; readonly label: string };

/**
 * `ecosystem:name@version` — the identity of a resolved package throughout the
 * engine. Opaque: build one with `packageKey`, and never parse one.
 */
export type PackageKey = string;

/** One package, pinned to one version, with every reason it was pulled in. */
export type ResolvedPackage = {
	/** The id of the ecosystem the package came from. */
	readonly ecosystem: string;
	readonly name: string;
	readonly version: string;
	readonly manifest: PackageManifest;
	/** The registry `manifest` came from, which serves the package's files. */
	readonly registry: string;
	readonly reasons: ReadonlyArray<Reason>;
};

/** Something we could not include, reported rather than thrown. */
export type ResolutionWarning = {
	readonly message: string;
	/** The package whose manifest contained the problem, as the run prints it. */
	readonly from?: string | undefined;
};

/** What one requested spec expanded to. */
export type RootResolution = {
	readonly spec: PackageSpec;
	/**
	 * The id of the ecosystem the spec resolved in. Always set, unlike
	 * `spec.ecosystem`, which is absent for the run's default.
	 */
	readonly ecosystem: string;
	/** The concrete versions the spec selected — more than one under `--all-versions`. */
	readonly versions: ReadonlyArray<string>;
	/** Closure per selected version, keyed by version. Drives `per-spec` layout. */
	readonly closures: ReadonlyMap<string, ReadonlyArray<PackageKey>>;
	/** Union of every per-version closure. */
	readonly closure: ReadonlyArray<PackageKey>;
};

/** The complete result of resolving every requested spec. */
export type Resolution = {
	readonly roots: ReadonlyArray<RootResolution>;
	/**
	 * The deduplicated union of every closure, sorted by ecosystem, then name,
	 * then the ecosystem's own version order.
	 */
	readonly packages: ReadonlyArray<ResolvedPackage>;
	readonly warnings: ReadonlyArray<ResolutionWarning>;
};

/** One pending item on the BFS frontier. */
type Task = {
	readonly ecosystem: string;
	readonly name: string;
	readonly selector: Selector;
	/** What the edge or the spec asks of the package beyond a version, which decides its edges. */
	readonly features: ReadonlyArray<string>;
	readonly reason: Reason;
	/** The edge that asked for the package. A root has none. */
	readonly edge?: Edge | undefined;
	/** Whether failing to resolve the package is warned about rather than fatal. A root's never is. */
	readonly optional: boolean;
};

/** The key of a package at one version, in the ecosystem with the id `ecosystem`. */
export const packageKey = (ecosystem: string, name: string, version: string): PackageKey =>
	`${ecosystem}:${name}@${version}`;

/** The key of a resolved package. */
export const keyOf = (pkg: {
	readonly ecosystem: string;
	readonly name: string;
	readonly version: string;
}): PackageKey => packageKey(pkg.ecosystem, pkg.name, pkg.version);

/** Index of a resolution by package key, for lookups during bundling. */
export const indexPackages = (resolution: Resolution): ReadonlyMap<PackageKey, ResolvedPackage> =>
	new Map(resolution.packages.map((pkg) => [keyOf(pkg), pkg]));

/**
 * Adds a package to `resolved`, or merges one more reason into its entry.
 *
 * Returns `true` only when the package was not there before.
 */
export const recordResolved = (
	resolved: Map<PackageKey, ResolvedPackage>,
	key: PackageKey,
	pkg: Omit<ResolvedPackage, "reasons">,
	reason: Reason,
): boolean => {
	const existing = resolved.get(key);
	if (existing === undefined) {
		resolved.set(key, { ...pkg, reasons: [reason] });
		return true;
	}
	if (!hasReason(existing.reasons, reason)) {
		resolved.set(key, { ...existing, reasons: [...existing.reasons, reason] });
	}
	return false;
};

const hasReason = (reasons: ReadonlyArray<Reason>, candidate: Reason): boolean =>
	reasons.some((reason) => {
		if (reason._tag === "Root" && candidate._tag === "Root")
			return reason.spec === candidate.spec;
		if (reason._tag === "Edge" && candidate._tag === "Edge") {
			return reason.from === candidate.from && reason.label === candidate.label;
		}
		return false;
	});

/** A limit an ecosystem can apply as given: a positive integer, or none. */
const positiveOrUndefined = (limit: number | undefined): number | undefined =>
	limit !== undefined && Number.isInteger(limit) && limit > 0 ? limit : undefined;

/**
 * Orders packages by ecosystem, then by name, then by the ecosystem's own
 * version order.
 */
const compareResolved =
	(ecosystems: Ecosystems) =>
	(a: ResolvedPackage, b: ResolvedPackage): number => {
		if (a.ecosystem !== b.ecosystem) return a.ecosystem < b.ecosystem ? -1 : 1;
		if (a.name !== b.name) return a.name < b.name ? -1 : 1;
		return ecosystemOf(a.ecosystem, ecosystems).compareVersions(a.version, b.version);
	};

/* -------------------------------------------------------------------------- */
/* Walk state                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * State shared across every walk in a run.
 *
 * Caching packuments and expanded edges here is what makes repeated walks
 * cheap: the second walk over `react@18.2.0` costs no network at all.
 */
type WalkState = {
	readonly resolved: Map<PackageKey, ResolvedPackage>;
	/** Keyed by `nodeKey`: a package's edges depend on the features it was asked for. */
	readonly edges: Map<string, ReadonlyArray<Task>>;
	/** Keyed by ecosystem id and name: two registries can publish the same name. */
	readonly packuments: Map<string, RegistryAnswer>;
	/**
	 * What each file said about its version's dependencies, keyed by
	 * `metadataKey`. Held as the pending answer, so two fibers asking at once
	 * share one request.
	 */
	readonly metadata: Map<string, Deferred.Deferred<FileMetadata, BundlerError>>;
	readonly warnings: Array<ResolutionWarning>;
	/** Warnings are deduplicated — the same skipped edge appears in many walks. */
	readonly warningKeys: Set<string>;
};

/** The key a package's registry answer is held under: two ecosystems may share a name. */
export const answerKey = (ecosystem: string, name: string): string => `${ecosystem}:${name}`;

/**
 * A walk state that starts from `base`: its packages are resolved, its
 * warnings given, and `answers` already hold for the packages they name.
 */
const makeWalkState = (
	base: Pick<Resolution, "packages" | "warnings">,
	answers: ReadonlyMap<string, RegistryAnswer>,
): WalkState => ({
	resolved: new Map(base.packages.map((pkg) => [keyOf(pkg), pkg])),
	edges: new Map(),
	packuments: new Map(answers),
	metadata: new Map(),
	warnings: [...base.warnings],
	warningKeys: new Set(base.warnings.map(warningKey)),
});

const warningKey = (warning: ResolutionWarning): string =>
	`${warning.from ?? ""}|${warning.message}`;

const addWarning = (state: WalkState, warning: ResolutionWarning): void => {
	const key = warningKey(warning);
	if (state.warningKeys.has(key)) return;
	state.warningKeys.add(key);
	state.warnings.push(warning);
};

/**
 * Fetches a packument from the first of its registries to know the package,
 * reusing anything already seen in this run.
 *
 * Two fibers in the same wave can race here and both fetch. That is one
 * duplicated GET at worst, and de-racing it would cost more complexity than it
 * saves. The first answer to arrive is the one both keep, so a package has one
 * registry for the whole run even if two registries answered.
 */
const getPackument = (
	state: WalkState,
	ecosystem: string,
	name: string,
	options: ResolveOptions,
): Effect.Effect<RegistryAnswer, BundlerError, Registries> =>
	Effect.gen(function* () {
		const key = answerKey(ecosystem, name);
		const cached = state.packuments.get(key);
		if (cached !== undefined) return cached;
		const answer = yield* askRegistries(ecosystem, name, options.registryFallback);
		const first = state.packuments.get(key) ?? answer;
		state.packuments.set(key, first);
		return first;
	});

/**
 * The key a file's metadata is held under. A backend may answer from the
 * manifest, and two manifests can list one URL, so the URL alone is not enough.
 */
const metadataKey = (
	ecosystem: string,
	registry: string,
	manifest: PackageManifest,
	dist: PackageDist,
): string => JSON.stringify([ecosystem, registry, manifest.name, manifest.version, dist.tarball]);

/** What one file says about its version's dependencies, asked of the registry once per run unless the asking fails. */
const fileMetadata = (
	state: WalkState,
	ecosystem: string,
	backend: Registry.Service,
	manifest: PackageManifest,
	dist: PackageDist,
	registry: string,
): Effect.Effect<FileMetadata, BundlerError> =>
	Effect.suspend(() => {
		const key = metadataKey(ecosystem, registry, manifest, dist);
		const pending = state.metadata.get(key);
		if (pending !== undefined) return Deferred.await(pending);

		const deferred = Deferred.makeUnsafe<FileMetadata, BundlerError>();
		state.metadata.set(key, deferred);
		// Fibers already waiting share a failure, but a later ask tries again, as
		// a packument is kept only once read.
		const asked = backend
			.metadata(manifest, dist, registry)
			.pipe(Effect.tapError(() => Effect.sync(() => state.metadata.delete(key))));
		return Effect.andThen(Deferred.into(asked, deferred), Deferred.await(deferred));
	});

/**
 * `manifest` with the edges its files declare: those of the first file its
 * ecosystem names that the registry can read. A version none of them
 * describes keeps no edges, with a warning naming each file and why.
 */
const withEdges = (
	state: WalkState,
	ecosystemId: string,
	manifest: PackageManifest,
	registry: string,
	options: ResolveOptions,
): Effect.Effect<PackageManifest, BundlerError, Registries> =>
	Effect.gen(function* () {
		const backend = yield* registryFor(ecosystemId);
		const unread: Array<string> = [];
		for (const dist of ecosystemOf(ecosystemId, options.ecosystems).metadataFiles(manifest)) {
			const metadata = yield* fileMetadata(
				state,
				ecosystemId,
				backend,
				manifest,
				dist,
				registry,
			);
			if (metadata._tag === "Read") {
				return metadata.edges === manifest.edges
					? manifest
					: { ...manifest, edges: metadata.edges };
			}
			unread.push(`${dist.filename}: ${metadata.reason}`);
		}

		const printed = formatPackage(
			{ ecosystem: ecosystemId, name: manifest.name, version: manifest.version },
			options.ecosystems,
		);
		addWarning(state, {
			from: printed,
			message:
				`The dependencies of ${printed} could not be read, so none of them were bundled ` +
				`(${unread.length === 0 ? "no file to read them from" : unread.join("; ")}). ` +
				`Add them as specs if the offline install needs them.`,
		});
		return manifest.edges.length === 0 ? manifest : { ...manifest, edges: [] };
	});

/* -------------------------------------------------------------------------- */
/* Edge expansion                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Expands one resolved manifest into the edges that follow from it. An edge
 * stays in the ecosystem of the package it leaves, which decides whether the
 * run follows it and what it points at.
 */
const edgesOf = (
	ecosystemId: string,
	manifest: PackageManifest,
	features: ReadonlyArray<string>,
	options: ResolveOptions,
): {
	readonly tasks: ReadonlyArray<Task>;
	readonly warnings: ReadonlyArray<ResolutionWarning>;
} => {
	const ecosystem = ecosystemOf(ecosystemId, options.ecosystems);
	const from = formatPackage(
		{ ecosystem: ecosystemId, name: manifest.name, version: manifest.version },
		options.ecosystems,
	);
	const prefix = ecosystem === options.ecosystems.default ? "" : `${ecosystemId}:`;
	const tasks: Array<Task> = [];
	const warnings: Array<ResolutionWarning> = [];

	for (const edge of manifest.edges) {
		if (!ecosystem.followsEdge(edge, features)) continue;

		const target = ecosystem.edgeTarget(edge);
		if (target._tag === "Unsupported") {
			warnings.push({
				from,
				message:
					`Skipped ${prefix}${edge.name}@${edge.requirement} (${target.reason}) — it cannot be fetched from a ` +
					`registry. Vendor it separately if the offline install needs it.`,
			});
			continue;
		}

		tasks.push({
			ecosystem: ecosystemId,
			name: target.name,
			selector: target.selector,
			features: target.features ?? [],
			reason: { _tag: "Edge", from, label: edge.label },
			edge,
			optional: !ecosystem.requiresEdge(edge, features),
		});
	}

	return { tasks, warnings };
};

/** A package asked for with some features: what a walk expands once. */
const nodeKey = (key: PackageKey, features: ReadonlyArray<string>): string =>
	`${key} [${featureKey(features)}]`;

/** Edges for a package asked for with `features`, computed once and cached. */
const edgesFor = (
	state: WalkState,
	ecosystem: string,
	manifest: PackageManifest,
	features: ReadonlyArray<string>,
	options: ResolveOptions,
): ReadonlyArray<Task> => {
	const key = nodeKey(packageKey(ecosystem, manifest.name, manifest.version), features);
	const cached = state.edges.get(key);
	if (cached !== undefined) return cached;

	const { tasks, warnings } = edgesOf(ecosystem, manifest, features, options);
	for (const warning of warnings) addWarning(state, warning);
	state.edges.set(key, tasks);
	return tasks;
};

/* -------------------------------------------------------------------------- */
/* The walk                                                                   */
/* -------------------------------------------------------------------------- */

/** What a task asks for, whichever edge asked: a package, a selector and features in one ecosystem. */
const taskId = (task: Task): string =>
	`${task.ecosystem}:${task.name} ${formatSelector(task.selector)} [${featureKey(task.features)}]`;

/**
 * Resolves everything reachable from `seeds`, returning the closure.
 *
 * `state` is mutated with newly resolved packages and warnings; the returned
 * array is scoped to *this* walk, which is what makes per-root-version
 * closures possible.
 */
const walk = (
	state: WalkState,
	seeds: ReadonlyArray<Task>,
	options: ResolveOptions,
): Effect.Effect<ReadonlyArray<PackageKey>, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const discovered = new Set<PackageKey>();
		// A package asked for with other features has other edges, so it is
		// expanded once for each set of them.
		const expanded = new Set<string>();
		// A (name, selector) pair is fetched and selected once, however many edges
		// ask for it. Large trees ask for `tslib@^2` hundreds of times.
		const selections = new Map<string, Selection>();
		// A pair is settled once an edge has produced a package for it, which is
		// also what terminates dependency cycles. Until then every edge that asks
		// is judged on its own: an optional edge that failed, or one its ecosystem
		// did not include, says nothing about the next edge to the same pair. That
		// one may be required, or kept, and dropping it would leave the bundle
		// short a package.
		const settled = new Set<string>();
		let frontier: ReadonlyArray<Task> = seeds;

		while (frontier.length > 0) {
			const pending = frontier.filter((task) => !settled.has(taskId(task)));

			// One task for each pair not selected yet: the first edge to ask.
			const unselected = new Map<string, Task>();
			for (const task of pending) {
				const id = taskId(task);
				if (!selections.has(id) && !unselected.has(id)) unselected.set(id, task);
			}

			// A wave selects concurrently and then merges serially below. That is
			// what gives real parallelism without a worker pool, and it is why the
			// walk's own state is written from one fiber.
			const selected = yield* Effect.forEach(
				[...unselected],
				([id, task]) =>
					Effect.map(
						select(state, task, options),
						(selection) => [id, selection] as const,
					),
				{ concurrency: options.concurrency },
			);
			for (const [id, selection] of selected) selections.set(id, selection);

			const next: Array<Task> = [];

			// Merged serially, in the order the edges were found, so what is recorded
			// does not depend on which request finished first.
			for (const task of pending) {
				const id = taskId(task);
				const selection = selections.get(id);
				if (selection === undefined || settled.has(id)) continue;

				if (selection._tag === "Unresolved") {
					// The pair already failed for an optional edge. A required one fails
					// the run with that answer, and the registry is not asked again.
					if (task.optional) continue;
					return yield* Effect.fail(selection.error);
				}

				const { registry } = selection;
				const kept = keptFor(task, selection.manifests, options);
				if (kept.length === 0) continue;
				settled.add(id);

				for (const manifest of kept) {
					const { ecosystem } = task;
					const pkg = { ecosystem, name: manifest.name, version: manifest.version };
					const key = keyOf(pkg);
					const added = recordResolved(
						state.resolved,
						key,
						{ ...pkg, manifest, registry },
						task.reason,
					);

					if (added) {
						yield* Progress.emit({
							_tag: "PackageResolved",
							...Progress.packageFields(pkg, options.ecosystems),
							resolvedCount: state.resolved.size,
							pendingCount: next.length,
						});

						if (manifest.deprecated !== undefined && manifest.deprecated !== "") {
							const printed = formatPackage(pkg, options.ecosystems);
							addWarning(state, {
								from: printed,
								message: `${printed} is deprecated: ${manifest.deprecated}`,
							});
						}
					}

					// Expand regardless of whether the package is new. A package resolved
					// during an earlier walk still has to contribute its subtree to
					// *this* walk's closure; `expanded` stops that from looping.
					discovered.add(key);
					const node = nodeKey(key, task.features);
					if (!expanded.has(node)) {
						expanded.add(node);
						next.push(...edgesFor(state, ecosystem, manifest, task.features, options));
					}
				}
			}

			frontier = next;
		}

		return [...discovered];
	});

/** What fetching and selecting one pair came to, shared by every edge that asks for it. */
type Selection =
	| {
			readonly _tag: "Selected";
			readonly manifests: ReadonlyArray<PackageManifest>;
			/** The registry the manifests came from. */
			readonly registry: string;
	  }
	/** An optional edge could not resolve the pair. `error` is what a required edge raises. */
	| { readonly _tag: "Unresolved"; readonly error: BundlerError };

/** The selected manifests a task's ecosystem keeps for the edge that asked. A root keeps all. */
const keptFor = (
	task: Task,
	manifests: ReadonlyArray<PackageManifest>,
	options: ResolveOptions,
): ReadonlyArray<PackageManifest> => {
	const { edge } = task;
	if (edge === undefined) return manifests;

	const ecosystem = ecosystemOf(task.ecosystem, options.ecosystems);
	return manifests.filter((manifest) => ecosystem.includes(edge, manifest));
};

/**
 * Fetches a task's package and selects the version(s) its selector names.
 *
 * `task` is the first edge to ask for the pair. When it is optional and the
 * pair cannot be resolved, the result is `Unresolved` and warned about, where
 * a required one fails.
 */
const select = (
	state: WalkState,
	task: Task,
	options: ResolveOptions,
): Effect.Effect<Selection, BundlerError, Registries> =>
	Effect.gen(function* () {
		const ecosystem = ecosystemOf(task.ecosystem, options.ecosystems);
		const answer = yield* getPackument(state, task.ecosystem, task.name, options);
		const { packument } = answer;

		// Transitive edges always collapse to a single best match; only root specs
		// ever fan out, and those arrive here already pinned to an exact version.
		const versions = yield* Effect.fromResult(
			ecosystem.selectVersions(packument, task.selector, {
				all: false,
				includePrerelease: options.includePrerelease,
			}),
		).pipe(Effect.mapError(namingRegistry(answer)));

		const manifests = yield* Effect.forEach(
			versions.flatMap((version) => packument.versions[version] ?? []),
			(manifest) => withEdges(state, task.ecosystem, manifest, answer.registry, options),
		);
		const selection: Selection = { _tag: "Selected", manifests, registry: answer.registry };
		return selection;
	}).pipe(
		Effect.catch((error) => {
			// A required edge that cannot be resolved is fatal. An optional one is
			// recorded and skipped.
			if (!task.optional) return Effect.fail(error);
			const prefix =
				task.ecosystem === options.ecosystems.default.id ? "" : `${task.ecosystem}:`;
			return Effect.sync((): Selection => {
				addWarning(state, {
					message:
						`Optional dependency ${prefix}${task.name}@${formatSelector(task.selector)} could not be ` +
						`resolved and was skipped: ${error.message}`,
				});
				return { _tag: "Unresolved", error };
			});
		}),
	);

/* -------------------------------------------------------------------------- */
/* Entry point                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Resolves every requested spec.
 *
 * Each selected root *version* is walked separately so `per-spec` layout has an
 * exact closure per tarball, while all walks share one cache, so a package
 * reached from twenty roots is fetched once.
 */
export const resolve = (
	specs: ReadonlyArray<PackageSpec>,
	options: ResolveOptions,
): Effect.Effect<Resolution, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		yield* Progress.emit({ _tag: "PhaseStarted", phase: Phase.Resolve, total: specs.length });

		const resolution = yield* resolveBeside(specs, options, {
			roots: [],
			packages: [],
			warnings: [],
		});

		yield* Progress.emit({ _tag: "PhaseCompleted", phase: Phase.Resolve });

		return resolution;
	});

/**
 * Resolves `specs` and merges them into `base`, a graph resolved some other
 * way. Nothing in `base` decides a version here: each spec and each of its
 * dependencies resolves as it would alone. A package both graphs reach is held
 * once, by key, with the reasons from each.
 *
 * `answers` are the registry answers `base` was resolved from, by `answerKey`.
 * A spec that names one of those packages reads the same answer, so the
 * package keeps one registry and one manifest across both graphs.
 *
 * The specs' roots come first. Reports no phase, so the caller can count both
 * graphs as one.
 */
export const resolveBeside = (
	specs: ReadonlyArray<PackageSpec>,
	options: ResolveOptions,
	base: Resolution,
	answers: ReadonlyMap<string, RegistryAnswer> = new Map(),
): Effect.Effect<Resolution, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const state = makeWalkState(base, answers);
		const roots: Array<RootResolution> = [];

		for (const spec of specs) {
			const ecosystem = specEcosystem(spec, options.ecosystems);
			const answer = yield* getPackument(state, ecosystem, spec.name, options);

			const versions = yield* Effect.fromResult(
				ecosystemOf(ecosystem, options.ecosystems).selectVersions(
					answer.packument,
					spec.selector,
					{
						all: options.allVersions,
						maxVersions: positiveOrUndefined(options.maxVersions),
						includePrerelease: options.includePrerelease,
					},
				),
			).pipe(Effect.mapError(namingRegistry(answer)));

			const closures = new Map<string, ReadonlyArray<PackageKey>>();
			const union = new Set<PackageKey>();

			for (const version of versions) {
				const closure = yield* walk(
					state,
					[
						{
							ecosystem,
							name: spec.name,
							selector: { _tag: "Exact", version },
							features: spec.features ?? [],
							reason: { _tag: "Root", spec: formatSpec(spec, options.ecosystems) },
							optional: false,
						},
					],
					options,
				);
				closures.set(version, closure);
				for (const key of closure) union.add(key);
			}

			roots.push({ spec, ecosystem, versions, closures, closure: [...union] });
		}

		return {
			roots: [...roots, ...base.roots],
			packages: [...state.resolved.values()].toSorted(compareResolved(options.ecosystems)),
			warnings: state.warnings,
		};
	});
