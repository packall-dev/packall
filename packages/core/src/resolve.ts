import * as Effect from "effect/Effect";

import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf, formatPackage, specEcosystem } from "./ecosystem/ecosystems.js";
import { Phase } from "./enums/phase.js";
import type { BundlerError } from "./errors.js";
import type { ResolveOptions } from "./options.js";
import * as Progress from "./progress.js";
import type { Edge, PackageManifest, Packument } from "./registry.js";
import { Registry } from "./registry.js";
import type { PackageSpec, Selector } from "./spec.js";
import { formatSelector, formatSpec } from "./spec.js";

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
	readonly reason: Reason;
	/** The edge that asked for the package. A root has none. */
	readonly edge?: Edge | undefined;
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
	readonly edges: Map<PackageKey, ReadonlyArray<Task>>;
	/** Keyed by ecosystem id and name: two registries can publish the same name. */
	readonly packuments: Map<string, Packument>;
	readonly warnings: Array<ResolutionWarning>;
	/** Warnings are deduplicated — the same skipped edge appears in many walks. */
	readonly warningKeys: Set<string>;
};

/** A walk state that starts from `base`: its packages are resolved, its warnings given. */
const makeWalkState = (base: Pick<Resolution, "packages" | "warnings">): WalkState => ({
	resolved: new Map(base.packages.map((pkg) => [keyOf(pkg), pkg])),
	edges: new Map(),
	packuments: new Map(),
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
 * Fetches a packument, reusing anything already seen in this run.
 *
 * Two fibers in the same wave can race here and both fetch. That is one
 * duplicated GET at worst, and de-racing it would cost more complexity than it
 * saves.
 */
const getPackument = (
	state: WalkState,
	ecosystem: string,
	name: string,
): Effect.Effect<Packument, BundlerError, Registry> =>
	Effect.gen(function* () {
		const key = `${ecosystem}:${name}`;
		const cached = state.packuments.get(key);
		if (cached !== undefined) return cached;
		const registry = yield* Registry;
		const packument = yield* registry.packument(name);
		state.packuments.set(key, packument);
		return packument;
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
		if (!ecosystem.followsEdge(edge)) continue;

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
			reason: { _tag: "Edge", from, label: edge.label },
			edge,
		});
	}

	return { tasks, warnings };
};

/** Edges for a package, computed once and cached. */
const edgesFor = (
	state: WalkState,
	ecosystem: string,
	manifest: PackageManifest,
	options: ResolveOptions,
): ReadonlyArray<Task> => {
	const key = packageKey(ecosystem, manifest.name, manifest.version);
	const cached = state.edges.get(key);
	if (cached !== undefined) return cached;

	const { tasks, warnings } = edgesOf(ecosystem, manifest, options);
	for (const warning of warnings) addWarning(state, warning);
	state.edges.set(key, tasks);
	return tasks;
};

/* -------------------------------------------------------------------------- */
/* The walk                                                                   */
/* -------------------------------------------------------------------------- */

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
): Effect.Effect<ReadonlyArray<PackageKey>, BundlerError, Registry | Progress.Progress> =>
	Effect.gen(function* () {
		const discovered = new Set<PackageKey>();
		// Guards against re-resolving the same (name, selector) pair. Large trees
		// ask for `tslib@^2` hundreds of times, and this is also what terminates
		// dependency cycles.
		const attempted = new Set<string>();
		let frontier: ReadonlyArray<Task> = seeds;

		while (frontier.length > 0) {
			const wave: Array<Task> = [];
			for (const task of frontier) {
				const id = `${task.ecosystem}:${task.name} ${formatSelector(task.selector)}`;
				if (attempted.has(id)) continue;
				attempted.add(id);
				wave.push(task);
			}
			if (wave.length === 0) break;

			// A wave resolves concurrently and then merges serially below. That is
			// what gives real parallelism without a worker pool, and it is why
			// nothing writes to `state` from more than one fiber — moving the merge
			// inside `resolveTask` would reintroduce exactly that.
			const results = yield* Effect.forEach(
				wave,
				(task) => resolveTask(state, task, options),
				{ concurrency: options.concurrency },
			);

			const next: Array<Task> = [];

			// Merged serially: every mutation of `state` happens on one fiber.
			for (const result of results) {
				if (result === null) continue;

				for (const { ecosystem, manifest, reason } of result) {
					const pkg = { ecosystem, name: manifest.name, version: manifest.version };
					const key = keyOf(pkg);
					const added = recordResolved(state.resolved, key, { ...pkg, manifest }, reason);

					if (added) {
						yield* Progress.emit({
							_tag: "PackageResolved",
							name: manifest.name,
							version: manifest.version,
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
					// *this* walk's closure; `attempted` stops that from looping.
					if (!discovered.has(key)) {
						discovered.add(key);
						next.push(...edgesFor(state, ecosystem, manifest, options));
					}
				}
			}

			frontier = next;
		}

		return [...discovered];
	});

/**
 * Resolves one task to its manifest(s).
 *
 * Returns `null` when an optional edge could not be resolved — the caller
 * treats that as "skip quietly".
 */
const resolveTask = (
	state: WalkState,
	task: Task,
	options: ResolveOptions,
): Effect.Effect<
	ReadonlyArray<{
		readonly ecosystem: string;
		readonly manifest: PackageManifest;
		readonly reason: Reason;
	}> | null,
	BundlerError,
	Registry
> =>
	Effect.gen(function* () {
		const ecosystem = ecosystemOf(task.ecosystem, options.ecosystems);
		const packument = yield* getPackument(state, task.ecosystem, task.name);

		// Transitive edges always collapse to a single best match; only root specs
		// ever fan out, and those arrive here already pinned to an exact version.
		const versions = yield* Effect.fromResult(
			ecosystem.selectVersions(packument, task.selector, {
				all: false,
				includePrerelease: options.includePrerelease,
			}),
		);

		const { edge } = task;

		return versions.flatMap((version) => {
			const manifest = packument.versions[version];
			if (manifest === undefined) return [];
			if (edge !== undefined && !ecosystem.includes(edge, manifest)) return [];

			return { ecosystem: task.ecosystem, manifest, reason: task.reason };
		});
	}).pipe(
		Effect.catch((error) => {
			// A required edge that cannot be resolved is fatal. An optional one is
			// recorded and skipped.
			if (task.edge?.optional !== true) return Effect.fail(error);
			const prefix =
				task.ecosystem === options.ecosystems.default.id ? "" : `${task.ecosystem}:`;
			return Effect.sync(() => {
				addWarning(state, {
					message:
						`Optional dependency ${prefix}${task.name}@${formatSelector(task.selector)} could not be ` +
						`resolved and was skipped: ${error.message}`,
				});
				return null;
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
): Effect.Effect<Resolution, BundlerError, Registry | Progress.Progress> =>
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
 * The specs' roots come first. Reports no phase, so the caller can count both
 * graphs as one.
 */
export const resolveBeside = (
	specs: ReadonlyArray<PackageSpec>,
	options: ResolveOptions,
	base: Resolution,
): Effect.Effect<Resolution, BundlerError, Registry | Progress.Progress> =>
	Effect.gen(function* () {
		const state = makeWalkState(base);
		const roots: Array<RootResolution> = [];

		for (const spec of specs) {
			const ecosystem = specEcosystem(spec, options.ecosystems);
			const packument = yield* getPackument(state, ecosystem, spec.name);

			const versions = yield* Effect.fromResult(
				ecosystemOf(ecosystem, options.ecosystems).selectVersions(
					packument,
					spec.selector,
					{
						all: options.allVersions,
						maxVersions: positiveOrUndefined(options.maxVersions),
						includePrerelease: options.includePrerelease,
					},
				),
			);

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
							reason: { _tag: "Root", spec: formatSpec(spec) },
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
