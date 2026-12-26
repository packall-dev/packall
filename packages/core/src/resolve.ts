import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import type { RegistryAnswer } from "./candidates.js";
import { askRegistries, namingRegistry } from "./candidates.js";
import type { Ecosystem, LeftOutEnvironment } from "./ecosystem/ecosystem.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf, formatPackage, formatSpec, specEcosystem } from "./ecosystem/ecosystems.js";
import { Phase } from "./enums/phase.js";
import type { BundlerError } from "./errors.js";
import {
	FilesMissingError,
	FilesRefusedError,
	InvalidSpecError,
	VersionConflictError,
} from "./errors.js";
import type { ResolveOptions } from "./options.js";
import type { PlatformFiles } from "./platform-files.js";
import * as Progress from "./progress.js";
import type {
	BuildRequirements,
	Edge,
	FileMetadata,
	PackageDist,
	PackageManifest,
	Packument,
	Registry,
} from "./registry.js";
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
 * The identity of a resolved package throughout the engine: `ecosystem:name@version`. Opaque: build
 * one with `packageKey`, and never parse one.
 */
export type PackageKey = string;

export type ResolvedPackage = {
	readonly ecosystem: string;
	readonly name: string;
	readonly version: string;
	readonly manifest: PackageManifest;
	/** The registry that returned `manifest`. The file URLs can point elsewhere. */
	readonly registry: string;
	readonly reasons: ReadonlyArray<Reason>;
	/**
	 * The environments the package was resolved in, each one of its
	 * ecosystem's `environments()`. A lockfile's package is resolved in each
	 * environment whose edges reach it. Absent where it was resolved for no one
	 * environment, as in an ecosystem with a single environment.
	 * `manifest.dists` holds the files the ecosystem keeps for them.
	 */
	readonly environments?: ReadonlyArray<string> | undefined;
};

/** Something we could not include, reported rather than thrown. */
export type ResolutionWarning = {
	readonly message: string;
	/** The package whose manifest contained the problem, as the run prints it. */
	readonly from?: string | undefined;
};

export type RootResolution = {
	readonly spec: PackageSpec;
	/**
	 * The id of the ecosystem the spec resolved in. Always set, unlike
	 * `spec.ecosystem`, which is absent for the run's default.
	 */
	readonly ecosystem: string;
	/**
	 * The concrete versions the spec selected — more than one under
	 * `--all-versions`, or where its ecosystem's environments select different
	 * ones. A version is listed only when it was resolved in one of them.
	 */
	readonly versions: ReadonlyArray<string>;
	/**
	 * Closure per selected version, keyed by version: the union of its
	 * closure in each environment the version is kept in. Drives `per-spec` layout.
	 */
	readonly closures: ReadonlyMap<string, ReadonlyArray<PackageKey>>;
	/** Union of every per-version closure. */
	readonly closure: ReadonlyArray<PackageKey>;
	/**
	 * The environments of its ecosystem the bundle holds the spec for: those
	 * it was resolved in, less those `Ecosystem.settleEnvironments` left out.
	 * Absent for an ecosystem with one environment, `undefined`.
	 */
	readonly environments?: ReadonlyArray<string> | undefined;
	/**
	 * The environments the spec was resolved in that the bundle holds it for
	 * none of its versions, as `Ecosystem.settleEnvironments` left them out,
	 * each with the first reason given. Absent when none was left out.
	 */
	readonly leftOut?: ReadonlyArray<LeftOutEnvironment> | undefined;
	/**
	 * The project's edge to the package, for a root a lockfile pins. Its
	 * ecosystem judges what narrowing to a platform does to the root, as it
	 * judges any edge. Absent for a root a spec named, which narrowing keeps.
	 */
	readonly edge?: Edge | undefined;
};

export type Resolution = {
	readonly roots: ReadonlyArray<RootResolution>;
	/**
	 * The deduplicated union of every closure, sorted by ecosystem, then name,
	 * then the ecosystem's own version order.
	 */
	readonly packages: ReadonlyArray<ResolvedPackage>;
	readonly warnings: ReadonlyArray<ResolutionWarning>;
	/**
	 * The platform-specific files of `packages`, measured against the size
	 * threshold, as `plan` sets it. Absent from a resolution `plan` did not
	 * return, and where the threshold was `0`.
	 */
	readonly platformFiles?: PlatformFiles | undefined;
};

/** One pending item on the BFS frontier. */
type Task = {
	/** Its `taskId`, held because a walk reads it for every edge and tasks outlive one walk. */
	readonly id: string;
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
	/**
	 * The package version whose edge asked, by its `answerKey`, and the
	 * features that version was asked for with, by `featureKey`. A root has none.
	 */
	readonly parent?:
		| { readonly key: string; readonly version: string; readonly features: string }
		| undefined;
	/** Whether the task asks for the version a package's disagreeing demands settled on. */
	readonly shared?: boolean | undefined;
};

/** The key of a package at one version, in the ecosystem with the id `ecosystem`. */
export const packageKey = (ecosystem: string, name: string, version: string): PackageKey =>
	`${ecosystem}:${name}@${version}`;

export const keyOf = (pkg: {
	readonly ecosystem: string;
	readonly name: string;
	readonly version: string;
}): PackageKey => packageKey(pkg.ecosystem, pkg.name, pkg.version);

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
	const reasons = hasReason(existing.reasons, reason)
		? existing.reasons
		: [...existing.reasons, reason];
	const environments = mergeEnvironments(existing.environments, pkg.environments);
	if (reasons !== existing.reasons || environments !== existing.environments) {
		const { environments: _held, ...rest } = existing;
		resolved.set(key, {
			...rest,
			reasons,
			...(environments === undefined ? {} : { environments }),
		});
	}
	return false;
};

/**
 * `held` with each of `more` it lacks, or `held` itself when it lacks none.
 * Either one absent stands for no one environment, which takes in every
 * environment, so the merge is absent too.
 */
const mergeEnvironments = (
	held: ReadonlyArray<string> | undefined,
	more: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> | undefined => {
	if (held === undefined || more === undefined) return undefined;
	const added = more.filter((environment) => !held.includes(environment));
	return added.length === 0 ? held : [...held, ...added];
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

/**
 * Whether a failure is one a walk meets in some environments and not others:
 * no version installs there, or none satisfies every dependency on a package.
 */
const dependsOnEnvironment = (error: BundlerError): boolean =>
	error._tag === "NoMatchingVersionsError" || error._tag === "VersionConflictError";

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

/** A package as walks find it. Its reasons wait for the walks its roots keep. */
type FoundPackage = Omit<ResolvedPackage, "reasons">;

/** Each package one walk reached, in the order it did, with the reasons that walk found. */
type Closure = ReadonlyMap<PackageKey, ReadonlySet<Reason>>;

/** Shared across every walk in a run, so a package walked again costs no network. */
type WalkState = {
	readonly resolved: Map<PackageKey, FoundPackage>;
	/** Keyed by `nodeKey` and environment: a package's edges depend on both. */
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
 * Fetches a packument from the first of its registries to know the package, reusing anything
 * already seen in this run.
 *
 * Two fibers in the same wave can race here and both fetch, which costs one duplicated GET at
 * worst. The first answer to arrive is the one both keep, so a package has one registry for the
 * whole run even if two registries answered.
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
 * `manifest` with the edges its files declare in `environment`: those of the
 * first file its ecosystem names there that the registry can read. A version
 * none of them describes keeps no edges, with a warning naming each file and
 * why.
 */
const withEdges = (
	state: WalkState,
	ecosystemId: string,
	manifest: PackageManifest,
	registry: string,
	environment: string | undefined,
	options: ResolveOptions,
): Effect.Effect<PackageManifest, BundlerError, Registries> =>
	Effect.gen(function* () {
		const backend = yield* registryFor(ecosystemId);
		const unread: Array<string> = [];
		const files = ecosystemOf(ecosystemId, options.ecosystems).metadataFiles(
			manifest,
			environment,
		);
		for (const dist of files) {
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
	environment: string | undefined,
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
		if (!ecosystem.followsEdge(edge, features, environment)) continue;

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

		const asked = {
			ecosystem: ecosystemId,
			name: target.name,
			selector: target.selector,
			features: target.features ?? [],
		};
		tasks.push({
			...asked,
			id: taskId(asked),
			reason: { _tag: "Edge", from, label: edge.label },
			edge,
			optional: !ecosystem.requiresEdge(edge, features, environment),
			parent: {
				key: answerKey(ecosystemId, manifest.name),
				version: manifest.version,
				features: featureKey(features),
			},
		});
	}

	return { tasks, warnings };
};

/** A package asked for with some features: what a walk expands once. */
const nodeKey = (key: PackageKey, features: ReadonlyArray<string>): string =>
	`${key} [${featureKey(features)}]`;

/**
 * Edges for a package asked for with `features` in `environment`, computed
 * once and cached: an environment can decide which edges are followed.
 */
const edgesFor = (
	state: WalkState,
	ecosystem: string,
	manifest: PackageManifest,
	features: ReadonlyArray<string>,
	environment: string | undefined,
	options: ResolveOptions,
): ReadonlyArray<Task> => {
	const key = JSON.stringify([
		nodeKey(packageKey(ecosystem, manifest.name, manifest.version), features),
		environment,
	]);
	const cached = state.edges.get(key);
	if (cached !== undefined) return cached;

	const { tasks, warnings } = edgesOf(ecosystem, manifest, features, environment, options);
	for (const warning of warnings) addWarning(state, warning);
	state.edges.set(key, tasks);
	return tasks;
};

/* -------------------------------------------------------------------------- */
/* The walk                                                                   */
/* -------------------------------------------------------------------------- */

/** What a task asks for, whichever edge asked: a package, a selector and features in one ecosystem. */
const taskId = (task: Pick<Task, "ecosystem" | "name" | "selector" | "features">): string =>
	`${task.ecosystem}:${task.name} ${formatSelector(task.selector)} [${featureKey(task.features)}]`;

/**
 * One edge or root that asked for a package in a walk, for an ecosystem that
 * installs one version: what it asked for and the versions it kept, or, for a
 * required one whose pair could not be resolved, why. Every one is recorded,
 * though the walk fetches and expands each pair once.
 */
type Demand = {
	readonly task: Task;
	readonly versions: ReadonlyArray<string>;
	readonly failure?: BundlerError | undefined;
};

/** A demand that counts in an installation, and whether every edge on its path from a root is required. */
type LiveDemand = { readonly demand: Demand; readonly required: boolean };

const forEnvironment = (environment: string | undefined): string =>
	environment === undefined ? "" : ` for ${environment}`;

/** A package asked for with some features, as liveness tracks it: `answerKey [features]`. */
const askedNode = (key: string, features: string): string => `${key} [${features}]`;

/**
 * Whether `selector` admits `version` in `environment`, as the ecosystem
 * reads several selectors together.
 */
const admits = (
	ecosystem: Ecosystem,
	packument: Packument,
	selector: Selector,
	version: string,
	environment: string | undefined,
	options: ResolveOptions,
): boolean =>
	ecosystem
		.sharedVersions(packument, [selector, { _tag: "Exact", version }], {
			all: true,
			includePrerelease: options.includePrerelease,
			environment,
		})
		.includes(version);

/** The best version every one of `demands` admits together, or `undefined` when none does or there are none. */
const bestShared = (
	ecosystem: Ecosystem,
	packument: Packument,
	demands: ReadonlyArray<LiveDemand>,
	environment: string | undefined,
	options: ResolveOptions,
): string | undefined => {
	if (demands.length === 0) return undefined;
	const selectors = new Map(
		demands.map(({ demand: { task } }) => [formatSelector(task.selector), task.selector]),
	);
	return ecosystem.sharedVersions(packument, [...selectors.values()], {
		all: true,
		includePrerelease: options.includePrerelease,
		environment,
	})[0];
};

const describeDemand = (ecosystem: Ecosystem, { task, versions }: Demand) => ({
	from: task.reason._tag === "Root" ? task.reason.spec : task.reason.from,
	asks: ecosystem.formatSpec(task.name, task.selector, task.features, undefined),
	best: versions.join(", "),
});

/** Warns that no version of a package satisfies every demand, naming the ones the bundle cannot meet. */
const warnLeftOut = (
	state: WalkState,
	ecosystem: Ecosystem,
	printed: string,
	left: ReadonlyArray<LiveDemand>,
	environment: string | undefined,
): void => {
	const listed = left.map(({ demand }) => {
		const { from, asks } = describeDemand(ecosystem, demand);
		return `${asks} from ${from}`;
	});
	addWarning(state, {
		message:
			`No version of ${printed} satisfies every dependency on it${forEnvironment(environment)}. ` +
			`The bundle holds none for ${listed.join("; ")}.`,
	});
};

/**
 * The demands that count while the installation holds `installed`, each with
 * whether it is required: those reachable from a root through versions the
 * installation holds. A demand made by a version asked for with features
 * counts only while a counting demand asks for that package with the same
 * features, and is required only when one of those is. So a dependency of a
 * version that lost, of an extra no one asks for any more, of a cycle no root
 * reaches, or of a package only an optional edge reaches, does not count, or
 * is not required.
 */
const liveDemands = (
	demands: ReadonlyArray<Demand>,
	installed: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<Demand, boolean> => {
	const nodes = new Map<string, boolean>();
	const live = new Map<Demand, boolean>();
	// Each pass only adds a demand or raises one to required, so the passes end.
	for (let changed = true; changed;) {
		changed = false;
		for (const demand of demands) {
			const required = requiredWhenReached(demand, installed, nodes);
			if (required === undefined || !raises(live.get(demand), required)) continue;
			live.set(demand, required);
			changed = true;
			if (demand.failure !== undefined) continue;
			const node = askedNode(
				answerKey(demand.task.ecosystem, demand.task.name),
				featureKey(demand.task.features),
			);
			nodes.set(node, required || nodes.get(node) === true);
		}
	}
	return live;
};

/**
 * Whether a demand is required where the installation reaches it, or
 * `undefined` where it does not: through a version the installation holds,
 * asked for with the features the demand was made with. `nodes` holds the
 * packages reached so far, by `askedNode`, each with whether it is required.
 */
const requiredWhenReached = (
	demand: Demand,
	installed: ReadonlyMap<string, ReadonlySet<string>>,
	nodes: ReadonlyMap<string, boolean>,
): boolean | undefined => {
	const { parent, optional } = demand.task;
	if (parent === undefined) return !optional;
	if (installed.get(parent.key)?.has(parent.version) !== true) return undefined;
	const reached = nodes.get(askedNode(parent.key, parent.features));
	return reached === undefined ? undefined : !optional && reached;
};

/** Whether `required` adds a demand that was not counting, or raises one that was optional. */
const raises = (known: boolean | undefined, required: boolean): boolean =>
	known === undefined || (known === false && required);

type Judgement =
	/** Fewer than two selectors ask, so each edge's best match is all it needs. */
	| { readonly _tag: "Agreed" }
	/** `version` satisfies every demand in `satisfied`, and none of `left`, which are optional. */
	| {
			readonly _tag: "Shared";
			readonly version: string;
			readonly satisfied: ReadonlyArray<LiveDemand>;
			readonly left: ReadonlyArray<LiveDemand>;
	  }
	/** No version satisfies the required demands, or there are none and no version satisfies all. */
	| {
			readonly _tag: "Conflict";
			readonly required: ReadonlyArray<LiveDemand>;
			readonly live: ReadonlyArray<LiveDemand>;
	  };

/**
 * Judges one package's counting demands in an ecosystem that installs one
 * version: the best version that satisfies all of them, or else the required
 * ones. A demand whose pair could not be resolved is judged on its own.
 */
const judgeDemands = (
	state: WalkState,
	live: ReadonlyArray<LiveDemand>,
	environment: string | undefined,
	options: ResolveOptions,
): Judgement => {
	const resolved = live.filter(({ demand }) => demand.failure === undefined);
	const [first] = resolved;
	const answer =
		first &&
		state.packuments.get(answerKey(first.demand.task.ecosystem, first.demand.task.name));
	const selectors = new Set(resolved.map(({ demand }) => formatSelector(demand.task.selector)));
	if (first === undefined || answer === undefined || selectors.size < 2)
		return { _tag: "Agreed" };

	const ecosystem = ecosystemOf(first.demand.task.ecosystem, options.ecosystems);
	const { packument } = answer;
	const required = resolved.filter((entry) => entry.required);
	const shared =
		bestShared(ecosystem, packument, resolved, environment, options) ??
		bestShared(ecosystem, packument, required, environment, options);
	if (shared === undefined) return { _tag: "Conflict", required, live: resolved };
	const satisfied = resolved.filter(({ demand }) =>
		admits(ecosystem, packument, demand.task.selector, shared, environment, options),
	);
	const left = resolved.filter((entry) => !satisfied.includes(entry));
	return { _tag: "Shared", version: shared, satisfied, left };
};

/** One answer to what the installation holds, with the demands that count under it. */
type Installation = {
	readonly installed: ReadonlyMap<string, ReadonlySet<string>>;
	readonly live: ReadonlyMap<Demand, boolean>;
};

const liveByPackage = (
	demands: ReadonlyMap<string, ReadonlyArray<Demand>>,
	live: ReadonlyMap<Demand, boolean>,
): ReadonlyMap<string, ReadonlyArray<LiveDemand>> =>
	new Map(
		[...demands].map(([key, asked]) => [
			key,
			asked.flatMap((demand) => {
				const required = live.get(demand);
				return required === undefined ? [] : [{ demand, required }];
			}),
		]),
	);

/** The versions of each package an installation holds, given the demands that count. */
const installedUnder = (
	state: WalkState,
	byPackage: ReadonlyMap<string, ReadonlyArray<LiveDemand>>,
	environment: string | undefined,
	options: ResolveOptions,
): ReadonlyMap<string, ReadonlySet<string>> =>
	new Map(
		[...byPackage].map(([key, live]) => {
			const judged = judgeDemands(state, live, environment, options);
			return [
				key,
				judged._tag === "Shared"
					? new Set([judged.version])
					: new Set(live.flatMap(({ demand }) => demand.versions)),
			];
		}),
	);

/** One `installed` map as text, to tell whether a pass changed it. */
const installedKey = (installed: ReadonlyMap<string, ReadonlySet<string>>): string =>
	JSON.stringify([...installed].map(([key, versions]) => [key, [...versions].toSorted()]));

/**
 * What the installation holds: for each package, the version its counting
 * demands settle on where they disagree, otherwise each one's best match, and
 * nothing when none counts. Which demands count depends on what is held, so
 * the answer is computed afresh from the last one, starting from every version
 * the walk kept, until an answer comes back.
 *
 * Returns every answer from the first that came back to the last: one when
 * the passes settle, and several when they cycle. No answer in a cycle is more
 * right than another.
 */
const settleInstalled = (
	state: WalkState,
	demands: ReadonlyMap<string, ReadonlyArray<Demand>>,
	environment: string | undefined,
	options: ResolveOptions,
): ReadonlyArray<Installation> => {
	const all = [...demands.values()].flat();
	const answers: Array<Installation> = [];
	const seen: Array<string> = [];
	let installed: ReadonlyMap<string, ReadonlySet<string>> = new Map(
		[...demands].map(([key, asked]) => [
			key,
			new Set(asked.flatMap((demand) => demand.versions)),
		]),
	);
	for (;;) {
		const live = liveDemands(all, installed);
		const next = installedUnder(state, liveByPackage(demands, live), environment, options);
		// Each pass is decided by the one before, so an answer seen again starts a cycle.
		const at = seen.indexOf(installedKey(next));
		if (at !== -1) return answers.slice(at);
		seen.push(installedKey(next));
		answers.push({ installed: next, live: liveDemands(all, next) });
		installed = next;
	}
};

/** The tasks that ask for a package's shared version, for each demand it satisfies, not added before. */
const sharedTasks = (judged: Judgement, emitted: Set<string>): ReadonlyArray<Task> => {
	if (judged._tag !== "Shared") return [];
	const selector: Selector = { _tag: "Exact", version: judged.version };
	const tasks: Array<Task> = [];
	for (const { demand } of judged.satisfied) {
		const id = taskId({ ...demand.task, selector });
		// Two edges to one pair are two reasons, so each adds a task.
		const edge = JSON.stringify([id, demand.task.reason]);
		if (emitted.has(edge)) continue;
		emitted.add(edge);
		tasks.push({ ...demand.task, id, selector, shared: true });
	}
	return tasks;
};

/**
 * Fails, when the installation settled, with the failure of the first
 * required demand that counts and could not be resolved, or with
 * `VersionConflictError` for the first package whose required demands no
 * version satisfies. Otherwise, and for every answer of a cycle, which is no
 * proof that no installation exists, warns about each such package and each
 * optional demand a shared version leaves out.
 */
const reportUnmet = (
	state: WalkState,
	answers: ReadonlyArray<Installation>,
	demands: ReadonlyMap<string, ReadonlyArray<Demand>>,
	environment: string | undefined,
	options: ResolveOptions,
): Result.Result<ReadonlyArray<Task>, BundlerError> => {
	const settled = answers.length === 1;
	for (const { live } of answers) {
		for (const entries of liveByPackage(demands, live).values()) {
			const reported = reportPackage(state, entries, settled, environment, options);
			if (Result.isFailure(reported)) return Result.fail(reported.failure);
		}
	}
	return Result.succeed([]);
};

/** What `reportPackage` fails with, where the installation settled: a required failure or conflict. */
const unmetFailure = (
	ecosystem: Ecosystem,
	printed: string,
	failed: LiveDemand | undefined,
	judged: Judgement,
	environment: string | undefined,
): BundlerError | undefined => {
	if (failed?.required === true && failed.demand.failure !== undefined) {
		return failed.demand.failure;
	}
	if (judged._tag !== "Conflict" || judged.required.length === 0) return undefined;
	const listed = judged.required.map(({ demand }) => describeDemand(ecosystem, demand));
	return new VersionConflictError(printed, environment, listed);
};

/**
 * The counting demand that could not be resolved, a required one first. One
 * reached only through an optional edge, such as a dependency of a package for
 * another platform, is warned about rather than failed on.
 */
const unresolvedDemand = (entries: ReadonlyArray<LiveDemand>): LiveDemand | undefined =>
	entries.find(({ demand, required }) => required && demand.failure) ??
	entries.find(({ demand }) => demand.failure);

/** The demands a judgement's version leaves out: all of them where they conflict. */
const leftOut = (judged: Judgement): ReadonlyArray<LiveDemand> =>
	judged._tag === "Shared" ? judged.left : judged._tag === "Conflict" ? judged.live : [];

/**
 * Reports one package's counting demands as `reportUnmet` does: fails, where
 * `settled`, on a required failure or conflict, and otherwise warns about the
 * demands its version leaves out and one that could not be resolved.
 */
const reportPackage = (
	state: WalkState,
	entries: ReadonlyArray<LiveDemand>,
	settled: boolean,
	environment: string | undefined,
	options: ResolveOptions,
): Result.Result<void, BundlerError> => {
	const [first] = entries;
	if (first === undefined) return Result.succeed(undefined);
	const { ecosystem: id, name } = first.demand.task;
	const ecosystem = ecosystemOf(id, options.ecosystems);
	const printed = `${ecosystem === options.ecosystems.default ? "" : `${id}:`}${name}`;
	const failed = unresolvedDemand(entries);
	const judged = judgeDemands(state, entries, environment, options);
	const failure = unmetFailure(ecosystem, printed, failed, judged, environment);
	if (settled && failure !== undefined) return Result.fail(failure);

	const left = leftOut(judged);
	if (left.length > 0) warnLeftOut(state, ecosystem, printed, left, environment);
	if (failed?.demand.failure !== undefined) {
		const { reason } = failed.demand.task;
		addWarning(state, {
			from: reason._tag === "Edge" ? reason.from : undefined,
			message: `${printed} may not be installable${forEnvironment(environment)}: ${failed.demand.failure.message}`,
		});
	}
	return Result.succeed(undefined);
};

/**
 * The tasks a walk's demands add once it has nothing left to expand: the
 * version each package settles on, for each demand it satisfies, where that
 * task has not been added before. `emitted` holds the ones that have. Where
 * what the installation holds cycles between answers, each answer's versions
 * are added.
 *
 * Only once nothing is left to add are the demands that cannot be met
 * reported, since walking what was added can retire them.
 */
const settleWalk = (
	state: WalkState,
	demands: ReadonlyMap<string, ReadonlyArray<Demand>>,
	emitted: Set<string>,
	environment: string | undefined,
	options: ResolveOptions,
): Result.Result<ReadonlyArray<Task>, BundlerError> => {
	const answers = settleInstalled(state, demands, environment, options);
	const added: Array<Task> = [];
	for (const { live } of answers) {
		for (const entries of liveByPackage(demands, live).values()) {
			added.push(...sharedTasks(judgeDemands(state, entries, environment, options), emitted));
		}
	}
	return added.length > 0
		? Result.succeed(added)
		: reportUnmet(state, answers, demands, environment, options);
};

/**
 * Whether a required task's failure to resolve waits until the walk knows
 * whether it counts: in an ecosystem that installs one version, a dependency
 * of a version the installation may not hold, which no version of satisfies.
 */
const defers = (task: Task, error: BundlerError, options: ResolveOptions): boolean =>
	task.parent !== undefined &&
	ecosystemOf(task.ecosystem, options.ecosystems).installsOneVersion &&
	(error._tag === "NoMatchingVersionsError" ||
		error._tag === "VersionNotFoundError" ||
		error._tag === "PackageNotFoundError");

/**
 * Records a demand of `task`, which kept `versions` or could not be resolved
 * for `failure`, where its ecosystem installs one version.
 */
const recordDemand = (
	run: WalkRun,
	task: Task,
	versions: ReadonlyArray<string>,
	failure?: BundlerError,
): void => {
	// A shared version's own task is the walk's answer to its demands, not one of them.
	if (task.shared === true) return;
	if (!ecosystemOf(task.ecosystem, run.options.ecosystems).installsOneVersion) return;
	const key = answerKey(task.ecosystem, task.name);
	const demand: Demand = { task, versions, ...(failure === undefined ? {} : { failure }) };
	const demands = run.demands.get(key);
	if (demands === undefined) run.demands.set(key, [demand]);
	else demands.push(demand);
};

/**
 * Adds a package to a walk's `staged` records, starting from what `state`
 * already holds for it. Returns `true` only when neither held it.
 */
const stage = ({ state, staged }: WalkRun, key: PackageKey, pkg: FoundPackage): boolean => {
	const found = staged.get(key) ?? state.resolved.get(key);
	if (found === undefined) {
		staged.set(key, pkg);
		return true;
	}
	const environments = mergeEnvironments(found.environments, pkg.environments);
	const { environments: _held, ...rest } = found;
	staged.set(key, environments === undefined ? rest : { ...rest, environments });
	return false;
};

const addReason = (run: WalkRun, key: PackageKey, reason: Reason): void => {
	const reasons = run.reached.get(key);
	if (reasons === undefined) run.reached.set(key, new Set([reason]));
	else reasons.add(reason);
};

type WalkRun = {
	readonly state: WalkState;
	readonly environment: string | undefined;
	readonly options: ResolveOptions;
	/** The walk's `Closure`. */
	readonly reached: Map<PackageKey, Set<Reason>>;
	/** What this walk resolved. Recorded in `state` when the walk completes. */
	readonly staged: Map<PackageKey, FoundPackage>;
	fresh: number;
	/**
	 * For an ecosystem that installs one version, every task that produced
	 * packages, by `answerKey`, and the tasks settling them has added.
	 */
	readonly demands: Map<string, Array<Demand>>;
	readonly emitted: Set<string>;
	/**
	 * A package asked for with other features has other edges, so it is expanded
	 * once for each set of them. This is what ends a dependency cycle.
	 */
	readonly expanded: Set<string>;
	/** The pairs, by `taskId`, whose every selected package this walk has recorded and expanded. */
	readonly settled: Set<string>;
};

/**
 * What a task whose pair could not be resolved comes to. The pair already
 * failed for an optional edge, and the registry is not asked again. A
 * required one fails the walk with that answer, unless whether it counts is
 * known only once the walk settles, where it is recorded as a demand.
 */
const mergeUnresolved = (
	run: WalkRun,
	task: Task,
	error: BundlerError,
): Effect.Effect<void, BundlerError> => {
	if (task.optional) return Effect.void;
	if (!defers(task, error, run.options)) return Effect.fail(error);
	recordDemand(run, task, [], error);
	return Effect.void;
};

/** Reports a package no walk had found before, with a warning where its version is deprecated. */
const announce = (
	run: WalkRun,
	pkg: Pick<FoundPackage, "ecosystem" | "name" | "version">,
	{ deprecated }: PackageManifest,
	pendingCount: number,
): Effect.Effect<void, never, Progress.Progress> =>
	Effect.gen(function* () {
		const { state, options } = run;
		yield* Progress.emit({
			_tag: "PackageResolved",
			...Progress.packageFields(pkg, options.ecosystems),
			resolvedCount: state.resolved.size + run.fresh,
			pendingCount,
		});
		if (deprecated === undefined || deprecated === "") return;
		const printed = formatPackage(pkg, options.ecosystems);
		addWarning(state, {
			from: printed,
			message: `${printed} is deprecated: ${deprecated}`,
		});
	});

/**
 * Records the packages one selected task produced, and adds the edges of
 * each it expands to `next`. Fails when a required task's pair could not be
 * resolved.
 *
 * Every task is merged, even one whose pair an earlier edge already asked for.
 * Each edge is a reason of its own, and is judged on its own: an optional edge
 * that failed, or one its ecosystem did not include, says nothing about the
 * next edge to the same pair.
 */
const mergeTask = (
	run: WalkRun,
	task: Task,
	selection: Selection,
	next: Array<Task>,
): Effect.Effect<void, BundlerError, Progress.Progress> =>
	Effect.gen(function* () {
		const { state, options } = run;
		if (selection._tag === "Unresolved")
			return yield* mergeUnresolved(run, task, selection.error);

		const { registry } = selection;
		const kept = keptFor(task, selection.manifests, options);
		if (kept.length === 0) return;
		recordDemand(
			run,
			task,
			kept.map((manifest) => manifest.version),
		);

		for (const manifest of kept) {
			const { ecosystem } = task;
			const pkg = { ecosystem, name: manifest.name, version: manifest.version };
			const key = keyOf(pkg);
			const environments =
				run.environment === undefined ? {} : { environments: [run.environment] };
			if (stage(run, key, { ...pkg, manifest, registry, ...environments })) {
				run.fresh += 1;
				yield* announce(run, pkg, manifest, next.length);
			}

			// Expand regardless of whether the package is new. A package resolved
			// during an earlier walk still has to contribute its subtree to
			// *this* walk's closure; `expanded` stops that from looping.
			addReason(run, key, task.reason);
			const node = nodeKey(key, task.features);
			if (!run.expanded.has(node)) {
				run.expanded.add(node);
				next.push(
					...edgesFor(
						state,
						ecosystem,
						manifest,
						task.features,
						run.environment,
						options,
					),
				);
			}
		}
		if (kept.length === selection.manifests.length) run.settled.add(task.id);
	});

/**
 * `mergeTask` for one more edge to a `settled` pair, which can add only a
 * demand and a reason. Most edges of a large closure are these, so each is
 * merged without an Effect of its own.
 */
const mergeSettled = (
	run: WalkRun,
	task: Task,
	manifests: ReadonlyArray<PackageManifest>,
): void => {
	const kept = keptFor(task, manifests, run.options);
	if (kept.length === 0) return;
	recordDemand(
		run,
		task,
		kept.map((manifest) => manifest.version),
	);
	for (const { name, version } of kept)
		addReason(run, packageKey(task.ecosystem, name, version), task.reason);
};

/**
 * Fetches and selects, concurrently, each pair `frontier` asks for that
 * `selections` does not hold yet, by the first task to ask for it.
 *
 * A wave selects concurrently and its tasks are merged serially after. That is
 * what gives real parallelism without a worker pool, and it is why the walk's
 * own state is written from one fiber.
 */
const selectWave = (
	run: WalkRun,
	frontier: ReadonlyArray<Task>,
	selections: Map<string, Selection>,
): Effect.Effect<void, BundlerError, Registries> =>
	Effect.gen(function* () {
		const unselected = new Map<string, Task>();
		for (const task of frontier) {
			const { id } = task;
			if (!selections.has(id) && !unselected.has(id)) unselected.set(id, task);
		}
		const selected = yield* Effect.forEach(
			[...unselected],
			([id, task]) =>
				Effect.map(
					select(run.state, task, run.environment, run.options),
					(selection) => [id, selection] as const,
				),
			{ concurrency: run.options.concurrency },
		);
		for (const [id, selection] of selected) selections.set(id, selection);
	});

/**
 * Resolves everything reachable from `seeds` in `environment`, returning the
 * closure.
 *
 * The packages it resolves are recorded in `state` once the walk completes,
 * so a walk that fails leaves none of them behind. Warnings are kept either
 * way. The closure and its reasons are scoped to *this* walk, which is what
 * makes per-root-version closures possible, and lets a root that drops an
 * environment drop the reasons only its walk found.
 */
const walk = (
	state: WalkState,
	seeds: ReadonlyArray<Task>,
	environment: string | undefined,
	options: ResolveOptions,
): Effect.Effect<Closure, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const run: WalkRun = {
			state,
			environment,
			options,
			reached: new Map(),
			staged: new Map(),
			fresh: 0,
			demands: new Map(),
			emitted: new Set(),
			expanded: new Set(),
			settled: new Set(),
		};
		// A (name, selector) pair is fetched and selected once, however many edges ask for it.
		const selections = new Map<string, Selection>();
		let frontier: ReadonlyArray<Task> = seeds;

		while (frontier.length > 0) {
			yield* selectWave(run, frontier, selections);

			const next: Array<Task> = [];

			// Merged serially, in the order the edges were found, so what is recorded
			// does not depend on which request finished first.
			for (const task of frontier) {
				const selection = selections.get(task.id);
				if (selection === undefined) continue;
				if (selection._tag === "Selected" && run.settled.has(task.id))
					mergeSettled(run, task, selection.manifests);
				else yield* mergeTask(run, task, selection, next);
			}

			frontier = next;
			// Once nothing is left to walk, each package more than one selector
			// reached may need one more version, whose edges are walked in turn.
			if (frontier.length === 0) {
				frontier = yield* Effect.fromResult(
					settleWalk(state, run.demands, run.emitted, environment, options),
				);
			}
		}

		for (const [key, pkg] of run.staged) state.resolved.set(key, pkg);
		return run.reached;
	});

/** What fetching and selecting one pair came to, shared by every edge that asks for it. */
type Selection =
	| {
			readonly _tag: "Selected";
			readonly manifests: ReadonlyArray<PackageManifest>;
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
	environment: string | undefined,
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
				environment,
			}),
		).pipe(Effect.mapError(namingRegistry(answer)));

		const manifests = yield* Effect.forEach(
			versions.flatMap((version) => packument.versions[version] ?? []),
			(manifest) =>
				withEdges(state, task.ecosystem, manifest, answer.registry, environment, options),
		);
		const selection: Selection = { _tag: "Selected", manifests, registry: answer.registry };
		return selection;
	}).pipe(
		Effect.catch((error) => {
			// A required edge that cannot be resolved is fatal, unless whether it
			// counts waits on the walk settling. An optional one is recorded and
			// skipped.
			if (!task.optional && !defers(task, error, options)) return Effect.fail(error);
			if (!task.optional) return Effect.succeed<Selection>({ _tag: "Unresolved", error });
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

/**
 * The environments of its ecosystem a spec applies in: those its condition
 * can hold in. Fails with `InvalidSpecError` when there are none.
 */
const environmentsFor = (
	spec: PackageSpec,
	rules: Ecosystem,
): Result.Result<ReadonlyArray<string | undefined>, InvalidSpecError> => {
	const { condition } = spec;
	const all = rules.environments();
	const environments = all.filter(
		(environment) => condition === undefined || rules.conditionHolds(condition, environment),
	);
	return environments.length > 0
		? Result.succeed(environments)
		: Result.fail(
				new InvalidSpecError(
					spec.raw,
					`it applies in none of the environments the run resolves for: ${all.join(", ")}`,
				),
			);
};

/**
 * Walks one version of a root in one environment. Where `fallible`, a
 * failure that environment decides is warned about and returned, so the
 * caller leaves the environment out for the root; any other fails the run.
 */
const walkRoot = (
	state: WalkState,
	spec: PackageSpec,
	ecosystem: string,
	version: string,
	environment: string | undefined,
	fallible: boolean,
	options: ResolveOptions,
): Effect.Effect<
	Result.Result<Closure, BundlerError>,
	BundlerError,
	Registries | Progress.Progress
> =>
	Effect.gen(function* () {
		const asked = {
			ecosystem,
			name: spec.name,
			selector: { _tag: "Exact", version },
			features: spec.features ?? [],
		} as const;
		const seed: Task = {
			...asked,
			id: taskId(asked),
			reason: { _tag: "Root", spec: formatSpec(spec, options.ecosystems) },
			optional: false,
		};
		const walked = yield* Effect.result(walk(state, [seed], environment, options));
		if (Result.isSuccess(walked)) return walked;
		if (!fallible || !dependsOnEnvironment(walked.failure)) {
			return yield* Effect.fail(walked.failure);
		}
		const printed = formatPackage({ ecosystem, name: spec.name, version }, options.ecosystems);
		addWarning(state, {
			from: printed,
			message: `${printed} is not bundled for ${environment}: ${walked.failure.message}`,
		});
		return walked;
	});

// Keep version and lock-edge selections out of serialized root summaries.
// A package's environments also include transitive uses.
export const keptByVersion = Symbol("keptByVersion");
type SettledRoot = RootResolution & { readonly [keptByVersion]?: Settlement["kept"] };

export const environmentsForVersion = (
	roots: readonly SettledRoot[],
	version: string,
	ecosystem: Ecosystem,
) => {
	const held = new Set<string>();
	for (const root of roots) {
		const environments = root[keptByVersion]?.get(version) ?? root.environments;
		if (environments === undefined) return undefined;
		for (const environment of environments) {
			if (environment === undefined) return undefined;
			held.add(environment);
		}
	}
	if (roots.length === 1) return [...held];
	// Keep the ecosystem's order even when requests arrive in reverse order.
	const ordered = ecosystem
		.environments()
		.flatMap((name) => (name !== undefined && held.delete(name) ? name : []));
	return [...ordered, ...held];
};

/**
 * A root's resolution from the closure each of its versions has in the
 * environments it was walked in and kept. With several, the versions are
 * merged into one order, best first, since each environment listed its own.
 */
const rootResolution = (
	spec: PackageSpec,
	ecosystem: string,
	closures: ReadonlyMap<string, ReadonlySet<PackageKey>>,
	environments: ReadonlyArray<string | undefined>,
	{ kept, notKept }: Settlement,
	merged: boolean,
	options: ResolveOptions,
): SettledRoot => {
	const rules = ecosystemOf(ecosystem, options.ecosystems);
	const versions = merged
		? [...closures.keys()].toSorted((a, b) => rules.compareVersions(b, a))
		: [...closures.keys()];
	const named = environments.flatMap((environment) => environment ?? []);
	return {
		spec,
		ecosystem,
		versions,
		closures: new Map(
			versions.map((version) => [version, Array.from(closures.get(version) ?? [])]),
		),
		closure: [...new Set([...closures.values()].flatMap((closure) => Array.from(closure)))],
		...(named.length === 0 ? {} : { environments: named }),
		...(versions.length > 1 && named.length > 0 ? { [keptByVersion]: kept } : {}),
		...(notKept.length === 0 ? {} : { leftOut: notKept }),
	};
};

/** What resolving a root in one environment came to: each version's closure, and the first failure kept. */
type EnvironmentOutcome = {
	readonly closures: ReadonlyMap<string, Closure>;
	readonly failure: BundlerError | undefined;
};

/**
 * Selects a root's versions for one environment and walks each there. Where
 * `fallible`, a failure that environment decides is returned rather than
 * failing the run, so the caller can leave the environment out for the root.
 */
const resolveInEnvironment = (
	state: WalkState,
	spec: PackageSpec,
	answer: RegistryAnswer,
	environment: string | undefined,
	fallible: boolean,
	options: ResolveOptions,
): Effect.Effect<EnvironmentOutcome, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const ecosystem = specEcosystem(spec, options.ecosystems);
		const rules = ecosystemOf(ecosystem, options.ecosystems);
		const selected = rules.selectVersions(answer.packument, spec.selector, {
			all: options.allVersions,
			maxVersions: positiveOrUndefined(options.maxVersions),
			includePrerelease: options.includePrerelease,
			environment,
		});
		if (Result.isFailure(selected)) {
			const failure = namingRegistry(answer)(selected.failure);
			if (!fallible) return yield* Effect.fail(failure);
			return { closures: new Map(), failure };
		}

		const closures = new Map<string, Closure>();
		let failure: BundlerError | undefined;
		for (const version of selected.success) {
			const walked = yield* walkRoot(
				state,
				spec,
				ecosystem,
				version,
				environment,
				fallible,
				options,
			);
			if (Result.isSuccess(walked)) closures.set(version, walked.success);
			else failure ??= walked.failure;
		}
		return { closures, failure };
	});

/** Each version's closure, by version, in each environment a root was resolved in. */
type ClosuresByEnvironment = ReadonlyMap<string | undefined, ReadonlyMap<string, Closure>>;

type Settlement = {
	readonly kept: ReadonlyMap<string, ReadonlyArray<string | undefined>>;
	/** The environments the root was resolved in that no version is kept in, each with its first reason. */
	readonly notKept: ReadonlyArray<LeftOutEnvironment>;
};

/** `a`, `a and b`, `a, b and c`. */
const listed = (items: ReadonlyArray<string>): string =>
	items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** The environments `where` one version of a root is kept in, and those its ecosystem left out of it. */
const settleVersion = (
	state: WalkState,
	rules: Ecosystem,
	resolved: ClosuresByEnvironment,
	version: string,
): {
	readonly where: ReadonlyArray<string | undefined>;
	readonly suited: ReadonlyArray<string | undefined>;
	readonly dropped: ReadonlyArray<LeftOutEnvironment>;
} => {
	const where = [...resolved.keys()].filter((environment) =>
		resolved.get(environment)?.has(version),
	);
	const dropped = rules.settleEnvironments(
		where.map((environment) => ({
			environment,
			manifests: [...(resolved.get(environment)?.get(version)?.keys() ?? [])].flatMap(
				(key) => state.resolved.get(key)?.manifest ?? [],
			),
		})),
	);
	const left = new Set(dropped.map((each) => each.environment));
	const suited = where.filter(
		(environment) => environment === undefined || !left.has(environment),
	);
	return { where, suited, dropped };
};

/** Warns that `unsuited`, of a root's `versions`, are kept everywhere though none suits them, and why. */
const warnUnsuited = (
	state: WalkState,
	spec: PackageSpec,
	versions: ReadonlyArray<string>,
	unsuited: ReadonlyArray<string>,
	reasons: ReadonlySet<string>,
	options: ResolveOptions,
): void => {
	const printed = formatSpec(spec, options.ecosystems);
	const one = unsuited.length === 1;
	const which =
		versions.length === 1
			? `${printed} is bundled for every environment it was resolved in, though none suits every package it needs`
			: `${printed} is bundled at ${listed(unsuited)} for every environment ${one ? "that version was" : "those versions were"} resolved in, though none suits every package ${one ? "it needs" : "they need"}`;
	addWarning(state, { from: printed, message: `${which}: ${[...reasons].join("; ")}.` });
};

/**
 * Which environments of `resolved` the bundle keeps each of a root's
 * versions in: those its ecosystem's `settleEnvironments` does not leave out
 * for that version's closure. A version it would leave out of every one keeps
 * them all, and the run warns once for the root with each reason.
 */
const settleEnvironments = (
	state: WalkState,
	spec: PackageSpec,
	rules: Ecosystem,
	resolved: ClosuresByEnvironment,
	options: ResolveOptions,
): Settlement => {
	const environments = [...resolved.keys()];
	const versions = [
		...new Set(environments.flatMap((each) => [...(resolved.get(each)?.keys() ?? [])])),
	];
	const kept = new Map<string, ReadonlyArray<string | undefined>>();
	const reasons = new Map<string, string>();
	const unsuited: Array<string> = [];
	const unsuitedReasons = new Set<string>();
	for (const version of versions) {
		const { where, suited, dropped } = settleVersion(state, rules, resolved, version);
		for (const each of dropped) {
			if (!reasons.has(each.environment)) reasons.set(each.environment, each.reason);
		}
		const keepsSome = suited.length > 0 || dropped.length === 0;
		kept.set(version, keepsSome ? suited : where);
		if (keepsSome) continue;
		unsuited.push(version);
		for (const each of dropped) unsuitedReasons.add(each.reason);
	}
	if (unsuited.length > 0)
		warnUnsuited(state, spec, versions, unsuited, unsuitedReasons, options);
	const anywhere = new Set([...kept.values()].flat());
	return {
		kept,
		notKept: environments.flatMap((environment) =>
			environment === undefined || anywhere.has(environment)
				? []
				: { environment, reason: reasons.get(environment) ?? "" },
		),
	};
};

/** The environments a package was kept in, and the reasons the walks kept there found for it. */
type Held = {
	readonly environments: Set<string | undefined>;
	readonly reasons: Set<Reason>;
};

/** Adds to what `held` has for a package. */
const hold = (
	held: Map<PackageKey, Held>,
	key: PackageKey,
	environments: Iterable<string | undefined>,
	reasons: Iterable<Reason>,
): void => {
	const known = held.get(key);
	if (known === undefined) {
		held.set(key, { environments: new Set(environments), reasons: new Set(reasons) });
		return;
	}
	for (const environment of environments) known.environments.add(environment);
	for (const reason of reasons) known.reasons.add(reason);
};

type RootOutcome = {
	readonly root: RootResolution;
	/** Each package of the root's closure, by key, as the root kept it. */
	readonly held: ReadonlyMap<PackageKey, Held>;
};

/**
 * Resolves one spec: its versions selected for each environment it applies
 * in, and each walked there. One with a single environment fails as soon as
 * anything does. With several, an environment the root cannot be resolved in
 * is left out for it, and the root fails only when it is resolved in none.
 * Of the rest, its ecosystem's `settleEnvironments` decides which the bundle
 * keeps for it.
 */
const resolveRoot = (
	state: WalkState,
	spec: PackageSpec,
	options: ResolveOptions,
): Effect.Effect<RootOutcome, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const ecosystem = specEcosystem(spec, options.ecosystems);
		const rules = ecosystemOf(ecosystem, options.ecosystems);
		const environments = yield* Effect.fromResult(environmentsFor(spec, rules));
		const answer = yield* getPackument(state, ecosystem, spec.name, options);
		const fallible = environments.length > 1;
		let failure: BundlerError | undefined;
		const resolved = new Map<string | undefined, ReadonlyMap<string, Closure>>();
		for (const environment of environments) {
			const outcome = yield* resolveInEnvironment(
				state,
				spec,
				answer,
				environment,
				fallible,
				options,
			);
			failure ??= outcome.failure;
			if (outcome.closures.size > 0) resolved.set(environment, outcome.closures);
		}
		if (resolved.size === 0 && failure !== undefined) return yield* Effect.fail(failure);

		const settlement = settleEnvironments(state, spec, rules, resolved, options);
		const { kept } = settlement;
		const { closures, held } = keptClosures(resolved, kept);
		const bundledFor = [...resolved.keys()].filter((environment) =>
			[...kept.values()].some((each) => each.includes(environment)),
		);
		return {
			root: rootResolution(
				spec,
				ecosystem,
				closures,
				bundledFor,
				settlement,
				fallible,
				options,
			),
			held,
		};
	});

/**
 * Each version's closure across the environments of `resolved` it is kept
 * in, and each package of them as those walks found it.
 */
const keptClosures = (
	resolved: ClosuresByEnvironment,
	kept: ReadonlyMap<string, ReadonlyArray<string | undefined>>,
) => {
	const closures = new Map<string, Set<PackageKey>>();
	const held = new Map<PackageKey, Held>();
	// In the order the walks ran, which is the order a package lists its reasons in.
	for (const [environment, walked] of resolved) {
		for (const [version, closure] of walked) {
			if (kept.get(version)?.includes(environment) !== true) continue;
			closures.set(version, new Set([...(closures.get(version) ?? []), ...closure.keys()]));
			for (const [key, reasons] of closure) hold(held, key, [environment], reasons);
		}
	}
	return { closures, held };
};

/** `reasons` with each one once: an edge walked in two environments gives two equal ones. */
const distinctReasons = (reasons: Iterable<Reason>): ReadonlyArray<Reason> => [
	...new Map(
		Array.from(reasons, (reason) => [
			JSON.stringify(reason._tag === "Root" ? [reason.spec] : [reason.from, reason.label]),
			reason,
		]),
	).values(),
];

/** A package no graph before this run held, with only the environments and reasons its roots kept. */
const settledPackage = (pkg: FoundPackage, kept: Held): ResolvedPackage => {
	const environments = pkg.environments?.filter((each) => kept.environments.has(each));
	return {
		...pkg,
		...(environments === undefined ? {} : { environments }),
		reasons: distinctReasons(kept.reasons),
	};
};

/**
 * A package of `base` with the environments and reasons `base` gave it and
 * those its roots kept, `kept`. An environment a walk tried and no root kept
 * is not among them.
 */
const settledBase = (original: ResolvedPackage, kept: Held | undefined): ResolvedPackage => {
	if (kept === undefined) return original;
	const environments = kept.environments.has(undefined)
		? undefined
		: mergeEnvironments(
				original.environments,
				[...kept.environments].flatMap((each) => each ?? []),
			);
	const { environments: _original, ...rest } = original;
	return {
		...rest,
		...(environments === undefined ? {} : { environments }),
		reasons: distinctReasons([...original.reasons, ...kept.reasons]),
	};
};

/**
 * `state`'s packages once each root has kept the environments it settled
 * on, and the printed names of those that are gone. A package records only
 * the environments a root kept it in and the reasons the walks kept there
 * found, and one no root kept is gone. A package of `base` stays, with its
 * own environments and reasons beside those a root kept.
 */
const settledPackages = (
	state: WalkState,
	held: ReadonlyMap<PackageKey, Held>,
	base: ReadonlyMap<PackageKey, ResolvedPackage>,
	options: ResolveOptions,
): { readonly packages: ReadonlyArray<ResolvedPackage>; readonly gone: ReadonlySet<string> } => {
	const gone = new Set<string>();
	for (const [key, pkg] of state.resolved) {
		if (!base.has(key) && !held.has(key)) gone.add(formatPackage(pkg, options.ecosystems));
	}
	const packages: Array<ResolvedPackage> = [];
	for (const [key, pkg] of state.resolved) {
		const kept = held.get(key);
		const original = base.get(key);
		if (original !== undefined) packages.push(settledBase(original, kept));
		else if (kept !== undefined) packages.push(settledPackage(pkg, kept));
	}
	return { packages, gone };
};

/**
 * A package with the files its ecosystem keeps for the environments it was
 * resolved in. One none of whose files is kept fails where the ecosystem
 * refuses them. One whose kept files leave it short of an environment fails
 * where the ecosystem says so. Otherwise one with no file kept keeps every
 * file, and the run warns, since a package with no file would leave the
 * bundle short of it.
 */
const withBundledFiles = (
	state: WalkState,
	pkg: ResolvedPackage,
	options: ResolveOptions,
): Result.Result<ResolvedPackage, FilesRefusedError | FilesMissingError> => {
	const ecosystem = ecosystemOf(pkg.ecosystem, options.ecosystems);
	const environments = pkg.environments ?? [undefined];
	const kept = ecosystem.bundledFiles(pkg.manifest, environments);
	const printed = formatPackage(pkg, options.ecosystems);
	const [first, ...rest] = kept;
	const refused =
		first === undefined ? ecosystem.filesRefused(pkg.manifest, environments) : undefined;
	if (refused !== undefined) {
		return Result.fail(
			new FilesRefusedError(pkg.manifest.name, pkg.manifest.version, printed, refused),
		);
	}
	const missing = ecosystem.filesMissing(pkg.manifest, environments);
	if (missing !== undefined) {
		return Result.fail(
			new FilesMissingError(
				pkg.manifest.name,
				pkg.manifest.version,
				printed,
				missing,
				pkg.ecosystem,
			),
		);
	}
	if (first === undefined) {
		const where =
			pkg.environments === undefined
				? "the platforms the run targets"
				: pkg.environments.join(", ");
		addWarning(state, {
			from: printed,
			message: `${printed} publishes no file for ${where}, so every file it publishes is bundled.`,
		});
		return Result.succeed(pkg);
	}
	if (kept.length === pkg.manifest.dists.length) return Result.succeed(pkg);
	return Result.succeed({ ...pkg, manifest: { ...pkg.manifest, dists: [first, ...rest] } });
};

/**
 * A warning for each file of `packages` its ecosystem says is built where it
 * is installed, saying what building it needs as its registry reads it. A
 * registry that cannot read it, or cannot be asked, leaves that unknown, and
 * the warning says why.
 */
const builtFileWarnings = (
	packages: ReadonlyArray<ResolvedPackage>,
	options: ResolveOptions,
): Effect.Effect<ReadonlyArray<ResolutionWarning>, never, Registries> =>
	Effect.forEach(
		packages.flatMap((pkg) => {
			const ecosystem = ecosystemOf(pkg.ecosystem, options.ecosystems);
			return ecosystem
				.builtFiles(pkg.manifest, pkg.environments ?? [undefined])
				.map((file) => ({ pkg, ecosystem, file }));
		}),
		({ pkg, ecosystem, file }) =>
			Effect.gen(function* () {
				const read = (yield* registryFor(pkg.ecosystem)).buildRequirements;
				const requirements: BuildRequirements =
					read === undefined
						? { _tag: "Unknown", reason: "its registry does not read them" }
						: yield* read(pkg.manifest, file.dist, pkg.registry).pipe(
								Effect.catch((error) =>
									Effect.succeed<BuildRequirements>({
										_tag: "Unknown",
										// Its first line, which a warning can carry; the rest is advice for the run.
										reason: (error.message.split("\n")[0] ?? "").replace(
											/\.$/,
											"",
										),
									}),
								),
							);
				const printed = formatPackage(pkg, options.ecosystems);
				return {
					from: printed,
					message: ecosystem.builtFileWarning(printed, pkg.manifest, file, requirements),
				};
			}),
		{ concurrency: options.concurrency },
	);

/* -------------------------------------------------------------------------- */
/* Entry point                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Resolves every requested spec.
 *
 * Each selected root *version* is walked separately so `per-spec` layout has an
 * exact closure per tarball, while all walks share one cache, so a package
 * reached from twenty roots is fetched once. A root is walked in each of its
 * ecosystem's environments its condition holds in, with its versions
 * selected for each, best first across them. Where there are several, one
 * no version of the root installs in is skipped, and one its walk cannot be
 * completed in, because no version of a dependency installs there or none
 * satisfies every dependency on a package, is left out for that root with a
 * warning. The root fails only when it is resolved in none of them. Of the
 * environments it resolves in, those its ecosystem's `settleEnvironments`
 * leaves out are dropped for it once it has been walked in all of them, and
 * the bundle keeps a package only where some root kept it.
 *
 * Fails with `InvalidSpecError` for a spec whose condition holds in none of
 * its ecosystem's environments, and with `VersionConflictError` when an
 * ecosystem that installs one version finds no version satisfying the
 * required dependencies on a package.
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
		const held = new Map<PackageKey, Held>();

		for (const spec of specs) {
			const outcome = yield* resolveRoot(state, spec, options);
			roots.push(outcome.root);
			for (const [key, { environments, reasons }] of outcome.held)
				hold(held, key, environments, reasons);
		}

		const settled = settledPackages(
			state,
			held,
			new Map(base.packages.map((pkg) => [keyOf(pkg), pkg])),
			options,
		);
		const packages = yield* Effect.forEach(settled.packages, (pkg) =>
			Effect.fromResult(withBundledFiles(state, pkg, options)),
		);
		for (const warning of yield* builtFileWarnings(packages, options)) {
			addWarning(state, warning);
		}
		return {
			roots: [...roots, ...base.roots],
			packages: packages.toSorted(compareResolved(options.ecosystems)),
			warnings: state.warnings.filter(
				(warning) => warning.from === undefined || !settled.gone.has(warning.from),
			),
		};
	});
