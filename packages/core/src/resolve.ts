import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import type { RegistryAnswer } from "./candidates.js";
import { askRegistries, namingRegistry } from "./candidates.js";
import type { Ecosystem } from "./ecosystem/ecosystem.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf, formatPackage, formatSpec, specEcosystem } from "./ecosystem/ecosystems.js";
import { Phase } from "./enums/phase.js";
import type { BundlerError } from "./errors.js";
import { InvalidSpecError, VersionConflictError } from "./errors.js";
import type { ResolveOptions } from "./options.js";
import * as Progress from "./progress.js";
import type {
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
	/**
	 * The concrete versions the spec selected — more than one under
	 * `--all-versions`, or where its ecosystem's environments select different
	 * ones. A version is listed only when it was resolved in one of them.
	 */
	readonly versions: ReadonlyArray<string>;
	/**
	 * Closure per selected version, keyed by version: the union of its
	 * closure in each environment it was resolved in. Drives `per-spec` layout.
	 */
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
	/** The package version whose edge asked, by its `answerKey`. A root has none. */
	readonly parent?: { readonly key: string; readonly version: string } | undefined;
	/** Whether the task asks for the version a package's disagreeing demands settled on. */
	readonly shared?: boolean | undefined;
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

/**
 * State shared across every walk in a run.
 *
 * Caching packuments and expanded edges here is what makes repeated walks
 * cheap: the second walk over `react@18.2.0` costs no network at all.
 */
type WalkState = {
	readonly resolved: Map<PackageKey, ResolvedPackage>;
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
	environment: string,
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

		tasks.push({
			ecosystem: ecosystemId,
			name: target.name,
			selector: target.selector,
			features: target.features ?? [],
			reason: { _tag: "Edge", from, label: edge.label },
			edge,
			optional: !ecosystem.requiresEdge(edge, features, environment),
			parent: { key: answerKey(ecosystemId, manifest.name), version: manifest.version },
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
	environment: string,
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
const taskId = (task: Task): string =>
	`${task.ecosystem}:${task.name} ${formatSelector(task.selector)} [${featureKey(task.features)}]`;

/** A task that produced packages in a walk, and the versions it kept. */
type Demand = { readonly task: Task; readonly versions: ReadonlyArray<string> };

/** Every version a selector admits in `environment`, best first, or none. */
const admittedVersions = (
	ecosystem: Ecosystem,
	packument: Packument,
	selector: Selector,
	environment: string,
	options: ResolveOptions,
): ReadonlyArray<string> =>
	Result.getOrElse(
		ecosystem.selectVersions(packument, selector, {
			all: true,
			includePrerelease: options.includePrerelease,
			environment,
		}),
		(): ReadonlyArray<string> => [],
	);

/** The best version every one of `demands` admits, or `undefined` when none does or there are none. */
const bestShared = (
	ecosystem: Ecosystem,
	demands: ReadonlyArray<Demand>,
	admitted: (demand: Demand) => ReadonlyArray<string>,
): string | undefined => {
	const [first, ...rest] = demands;
	if (first === undefined) return undefined;
	return admitted(first)
		.filter((version) => rest.every((demand) => admitted(demand).includes(version)))
		.toSorted((a, b) => ecosystem.compareVersions(b, a))[0];
};

/** ` for <environment>`, or nothing for the one an ecosystem has by default. */
const forEnvironment = (environment: string): string =>
	environment === "" ? "" : ` for ${environment}`;

/** What each demand's selector admits in `environment`, asked once for each selector. */
const admittedBy = (
	ecosystem: Ecosystem,
	packument: Packument,
	environment: string,
	options: ResolveOptions,
): ((demand: Demand) => ReadonlyArray<string>) => {
	const cache = new Map<string, ReadonlyArray<string>>();
	return ({ task }) => {
		const key = formatSelector(task.selector);
		const known =
			cache.get(key) ??
			admittedVersions(ecosystem, packument, task.selector, environment, options);
		cache.set(key, known);
		return known;
	};
};

/** A demand as `VersionConflictError` names it. */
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
	left: ReadonlyArray<Demand>,
	environment: string,
): void => {
	const listed = left.map((demand) => {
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
 * The demands that count while `installed` holds: one made by a version the
 * installation does not hold is one it never meets. A root's always counts,
 * and so does one whose package `installed` has not judged yet.
 */
const liveDemands = (
	asked: ReadonlyArray<Demand>,
	installed: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyArray<Demand> =>
	asked.filter(({ task: { parent } }) => {
		const versions = parent === undefined ? undefined : installed.get(parent.key);
		return versions === undefined || parent === undefined || versions.has(parent.version);
	});

/** The versions of a package an installation holds, given what its live demands came to. */
const installedBy = (live: ReadonlyArray<Demand>, judged: Judgement): ReadonlySet<string> =>
	judged._tag === "Shared"
		? new Set([judged.version])
		: new Set(live.flatMap((demand) => demand.versions));

/** What one package's live demands come to. */
type Judgement =
	/** Fewer than two selectors ask, so each edge's best match is all it needs. */
	| { readonly _tag: "Agreed" }
	/**
	 * `version` satisfies every demand in `satisfied`, and none of `left`,
	 * which are optional.
	 */
	| {
			readonly _tag: "Shared";
			readonly version: string;
			readonly satisfied: ReadonlyArray<Demand>;
			readonly left: ReadonlyArray<Demand>;
	  }
	/** No version satisfies the required demands, or there are none and no version satisfies all. */
	| {
			readonly _tag: "Conflict";
			readonly required: ReadonlyArray<Demand>;
			readonly live: ReadonlyArray<Demand>;
	  };

/**
 * Judges one package's live demands in an ecosystem that installs one
 * version: the best version that satisfies all of them, or else the required
 * ones.
 */
const judgeDemands = (
	state: WalkState,
	live: ReadonlyArray<Demand>,
	environment: string,
	options: ResolveOptions,
): Judgement => {
	const [first] = live;
	const answer = first && state.packuments.get(answerKey(first.task.ecosystem, first.task.name));
	const selectors = new Set(live.map((demand) => formatSelector(demand.task.selector)));
	if (first === undefined || answer === undefined || selectors.size < 2)
		return { _tag: "Agreed" };

	const ecosystem = ecosystemOf(first.task.ecosystem, options.ecosystems);
	const admitted = admittedBy(ecosystem, answer.packument, environment, options);
	const required = live.filter((demand) => !demand.task.optional);
	const shared =
		bestShared(ecosystem, live, admitted) ?? bestShared(ecosystem, required, admitted);
	if (shared === undefined) return { _tag: "Conflict", required, live };
	const satisfied = live.filter((demand) => admitted(demand).includes(shared));
	const left = live.filter((demand) => !satisfied.includes(demand));
	return { _tag: "Shared", version: shared, satisfied, left };
};

/** One `installed` map as text, to tell whether a pass changed it. */
const installedKey = (installed: ReadonlyMap<string, ReadonlySet<string>>): string =>
	JSON.stringify([...installed].map(([key, versions]) => [key, [...versions].toSorted()]));

/**
 * The versions of each package the installation holds: the one its live
 * demands settle on where they disagree, or else each one's best match, and
 * none when no demand on it counts. Computed afresh from the last answer
 * until an answer comes back, since what one package holds decides which
 * demands on another count.
 *
 * Returns every answer from the first that came back to the last: one when
 * the passes settle, and several when they cycle, as when two packages'
 * newest versions each retire the other's demands. No answer in a cycle is
 * more right than another.
 */
const settleInstalled = (
	state: WalkState,
	demands: ReadonlyMap<string, ReadonlyArray<Demand>>,
	environment: string,
	options: ResolveOptions,
): ReadonlyArray<ReadonlyMap<string, ReadonlySet<string>>> => {
	const answers: Array<ReadonlyMap<string, ReadonlySet<string>>> = [];
	const seen: Array<string> = [];
	let installed: ReadonlyMap<string, ReadonlySet<string>> = new Map();
	for (;;) {
		const next = new Map<string, ReadonlySet<string>>();
		for (const [key, asked] of demands) {
			const live = liveDemands(asked, installed);
			next.set(key, installedBy(live, judgeDemands(state, live, environment, options)));
		}
		// Each pass is decided by the one before, so an answer seen again starts a cycle.
		const at = seen.indexOf(installedKey(next));
		if (at !== -1) return answers.slice(at);
		seen.push(installedKey(next));
		answers.push(next);
		installed = next;
	}
};

/** A package whose live demands disagree, by one of its demands, and what they came to. */
type Unmet = { readonly asked: Demand; readonly judged: Judgement };

/** The tasks that ask for a package's shared version, for each demand it satisfies, not added before. */
const sharedTasks = (judged: Judgement, emitted: Set<string>): ReadonlyArray<Task> => {
	if (judged._tag !== "Shared") return [];
	const selector: Selector = { _tag: "Exact", version: judged.version };
	const tasks: Array<Task> = [];
	for (const { task } of judged.satisfied) {
		const shared: Task = { ...task, selector, shared: true };
		if (emitted.has(taskId(shared))) continue;
		emitted.add(taskId(shared));
		tasks.push(shared);
	}
	return tasks;
};

/** Whether a package's required demands are ones no version satisfies. */
const conflicts = ({ judged }: Unmet): boolean =>
	judged._tag === "Conflict" && judged.required.length > 0;

/**
 * Fails with `VersionConflictError` for the first package whose required
 * demands no version satisfies, and otherwise warns about each optional
 * demand a package's version leaves out.
 */
const reportUnmet = (
	state: WalkState,
	unmet: ReadonlyArray<Unmet>,
	environment: string,
	options: ResolveOptions,
): Result.Result<ReadonlyArray<Task>, VersionConflictError> => {
	for (const { asked, judged } of unmet) {
		const { ecosystem: id, name } = asked.task;
		const ecosystem = ecosystemOf(id, options.ecosystems);
		const printed = `${ecosystem === options.ecosystems.default ? "" : `${id}:`}${name}`;
		if (judged._tag === "Conflict" && conflicts({ asked, judged })) {
			const listed = judged.required.map((demand) => describeDemand(ecosystem, demand));
			return Result.fail(new VersionConflictError(printed, environment, listed));
		}
		const left =
			judged._tag === "Shared" ? judged.left : judged._tag === "Conflict" ? judged.live : [];
		if (left.length > 0) warnLeftOut(state, ecosystem, printed, left, environment);
	}
	return Result.succeed([]);
};

/**
 * The tasks a walk's demands add once it has nothing left to expand: the
 * version each package settles on, for each demand it satisfies, where that
 * task has not been added before. `emitted` holds the ones that have.
 *
 * Only once nothing is left to add does a package whose required demands no
 * version satisfies fail the walk with `VersionConflictError`, and one whose
 * shared version leaves optional demands out warn, since walking what was
 * added can retire either. Where what the installation holds cycles between
 * answers, each answer's versions are added, and the walk fails only when
 * every answer has a conflict.
 */
const settleWalk = (
	state: WalkState,
	demands: ReadonlyMap<string, ReadonlyArray<Demand>>,
	emitted: Set<string>,
	environment: string,
	options: ResolveOptions,
): Result.Result<ReadonlyArray<Task>, VersionConflictError> => {
	const added: Array<Task> = [];
	const unmetByAnswer = settleInstalled(state, demands, environment, options).map((installed) => {
		const unmet: Array<Unmet> = [];
		for (const asked of demands.values()) {
			const judged = judgeDemands(state, liveDemands(asked, installed), environment, options);
			const [first] = asked;
			if (first !== undefined && judged._tag !== "Agreed")
				unmet.push({ asked: first, judged });
			added.push(...sharedTasks(judged, emitted));
		}
		return unmet;
	});
	if (added.length > 0) return Result.succeed(added);
	const [first = []] = unmetByAnswer;
	const kept = unmetByAnswer.find((unmet) => !unmet.some(conflicts)) ?? first;
	return reportUnmet(state, kept, environment, options);
};

/** Records that `task` produced `kept` in a walk, where its ecosystem installs one version. */
const recordDemand = (
	demands: Map<string, Array<Demand>>,
	task: Task,
	kept: ReadonlyArray<PackageManifest>,
	options: ResolveOptions,
): void => {
	// A shared version's own task is the walk's answer to its demands, not one of them.
	if (task.shared === true) return;
	if (!ecosystemOf(task.ecosystem, options.ecosystems).installsOneVersion) return;
	const key = answerKey(task.ecosystem, task.name);
	const demand = { task, versions: kept.map((manifest) => manifest.version) };
	demands.set(key, [...(demands.get(key) ?? []), demand]);
};

/**
 * Adds a package to a walk's `staged` records, starting from what `state`
 * already holds for it. Returns `true` only when neither held it.
 */
const stage = (
	state: WalkState,
	staged: Map<PackageKey, ResolvedPackage>,
	key: PackageKey,
	pkg: Omit<ResolvedPackage, "reasons">,
	reason: Reason,
): boolean => {
	const recorded = state.resolved.get(key);
	if (recorded !== undefined && !staged.has(key)) staged.set(key, recorded);
	return recordResolved(staged, key, pkg, reason);
};

/** What one walk holds while it runs, beside the run's shared `state`. */
type WalkRun = {
	readonly state: WalkState;
	readonly environment: string;
	readonly options: ResolveOptions;
	readonly discovered: Set<PackageKey>;
	/**
	 * What this walk resolved, each entry with the reasons `state` already held
	 * for it. Recorded in `state` when the walk completes.
	 */
	readonly staged: Map<PackageKey, ResolvedPackage>;
	/** How many packages this walk resolved that `state` did not hold. */
	fresh: number;
	/**
	 * For an ecosystem that installs one version, every task that produced
	 * packages, by `answerKey`, and the tasks settling them has added.
	 */
	readonly demands: Map<string, Array<Demand>>;
	readonly emitted: Set<string>;
	/** A package asked for with other features has other edges, so it is expanded once for each set of them. */
	readonly expanded: Set<string>;
	/**
	 * A pair is settled once an edge has produced a package for it, which is
	 * also what terminates dependency cycles. Until then every edge that asks
	 * is judged on its own: an optional edge that failed, or one its ecosystem
	 * did not include, says nothing about the next edge to the same pair. That
	 * one may be required, or kept, and dropping it would leave the bundle
	 * short a package.
	 */
	readonly settled: Set<string>;
};

/**
 * Records the packages one selected task produced, and adds the edges of
 * each it expands to `next`. Fails when a required task's pair could not be
 * resolved.
 */
const mergeTask = (
	run: WalkRun,
	task: Task,
	selection: Selection,
	next: Array<Task>,
): Effect.Effect<void, BundlerError, Progress.Progress> =>
	Effect.gen(function* () {
		const { state, options } = run;
		if (selection._tag === "Unresolved") {
			// The pair already failed for an optional edge. A required one fails
			// the run with that answer, and the registry is not asked again.
			if (task.optional) return;
			return yield* Effect.fail(selection.error);
		}

		const { registry } = selection;
		const kept = keptFor(task, selection.manifests, options);
		if (kept.length === 0) return;
		run.settled.add(taskId(task));
		recordDemand(run.demands, task, kept, options);

		for (const manifest of kept) {
			const { ecosystem } = task;
			const pkg = { ecosystem, name: manifest.name, version: manifest.version };
			const key = keyOf(pkg);
			if (stage(state, run.staged, key, { ...pkg, manifest, registry }, task.reason)) {
				run.fresh += 1;
				yield* Progress.emit({
					_tag: "PackageResolved",
					...Progress.packageFields(pkg, options.ecosystems),
					resolvedCount: state.resolved.size + run.fresh,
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
			run.discovered.add(key);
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
	});

/**
 * Fetches and selects, concurrently, each pair `pending` asks for that
 * `selections` does not hold yet, by the first task to ask for it.
 *
 * A wave selects concurrently and its tasks are merged serially after. That is
 * what gives real parallelism without a worker pool, and it is why the walk's
 * own state is written from one fiber.
 */
const selectWave = (
	run: WalkRun,
	pending: ReadonlyArray<Task>,
	selections: Map<string, Selection>,
): Effect.Effect<void, BundlerError, Registries> =>
	Effect.gen(function* () {
		const unselected = new Map<string, Task>();
		for (const task of pending) {
			const id = taskId(task);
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
 * way. The returned array is scoped to *this* walk, which is what makes
 * per-root-version closures possible.
 */
const walk = (
	state: WalkState,
	seeds: ReadonlyArray<Task>,
	environment: string,
	options: ResolveOptions,
): Effect.Effect<ReadonlyArray<PackageKey>, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const run: WalkRun = {
			state,
			environment,
			options,
			discovered: new Set(),
			staged: new Map(),
			fresh: 0,
			demands: new Map(),
			emitted: new Set(),
			expanded: new Set(),
			settled: new Set(),
		};
		// A (name, selector) pair is fetched and selected once, however many edges
		// ask for it. Large trees ask for `tslib@^2` hundreds of times.
		const selections = new Map<string, Selection>();
		let frontier: ReadonlyArray<Task> = seeds;

		while (frontier.length > 0) {
			const pending = frontier.filter((task) => !run.settled.has(taskId(task)));
			yield* selectWave(run, pending, selections);

			const next: Array<Task> = [];

			// Merged serially, in the order the edges were found, so what is recorded
			// does not depend on which request finished first.
			for (const task of pending) {
				const id = taskId(task);
				const selection = selections.get(id);
				if (selection === undefined || run.settled.has(id)) continue;
				yield* mergeTask(run, task, selection, next);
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
		return [...run.discovered];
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
	environment: string,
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

/**
 * The environments of its ecosystem a spec applies in: those its condition
 * can hold in. Fails with `InvalidSpecError` when there are none.
 */
const environmentsFor = (
	spec: PackageSpec,
	rules: Ecosystem,
): Result.Result<ReadonlyArray<string>, InvalidSpecError> => {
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
	environment: string,
	fallible: boolean,
	options: ResolveOptions,
): Effect.Effect<
	Result.Result<ReadonlyArray<PackageKey>, BundlerError>,
	BundlerError,
	Registries | Progress.Progress
> =>
	Effect.gen(function* () {
		const seed: Task = {
			ecosystem,
			name: spec.name,
			selector: { _tag: "Exact", version },
			features: spec.features ?? [],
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

/**
 * A root's resolution from the closure each of its versions has in the
 * environments it was walked in. With several, the versions are merged into
 * one order, best first, since each environment listed its own.
 */
const rootResolution = (
	spec: PackageSpec,
	ecosystem: string,
	closures: ReadonlyMap<string, ReadonlySet<PackageKey>>,
	merged: boolean,
	options: ResolveOptions,
): RootResolution => {
	const rules = ecosystemOf(ecosystem, options.ecosystems);
	const versions = merged
		? [...closures.keys()].toSorted((a, b) => rules.compareVersions(b, a))
		: [...closures.keys()];
	return {
		spec,
		ecosystem,
		versions,
		closures: new Map(
			versions.map((version) => [version, Array.from(closures.get(version) ?? [])]),
		),
		closure: [...new Set([...closures.values()].flatMap((closure) => Array.from(closure)))],
	};
};

/** What resolving a root in one environment came to: each version's closure, and the first failure kept. */
type EnvironmentOutcome = {
	readonly closures: ReadonlyMap<string, ReadonlyArray<PackageKey>>;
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
	environment: string,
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

		const closures = new Map<string, ReadonlyArray<PackageKey>>();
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

/**
 * Resolves one spec: its versions selected for each environment it applies
 * in, and each walked there. One with a single environment fails as soon as
 * anything does. With several, an environment the root cannot be resolved in
 * is left out for it, and the root fails only when it is resolved in none.
 */
const resolveRoot = (
	state: WalkState,
	spec: PackageSpec,
	options: ResolveOptions,
): Effect.Effect<RootResolution, BundlerError, Registries | Progress.Progress> =>
	Effect.gen(function* () {
		const ecosystem = specEcosystem(spec, options.ecosystems);
		const rules = ecosystemOf(ecosystem, options.ecosystems);
		const environments = yield* Effect.fromResult(environmentsFor(spec, rules));
		const answer = yield* getPackument(state, ecosystem, spec.name, options);
		const fallible = environments.length > 1;
		let failure: BundlerError | undefined;
		const closures = new Map<string, Set<PackageKey>>();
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
			for (const [version, keys] of outcome.closures) {
				closures.set(version, new Set([...(closures.get(version) ?? []), ...keys]));
			}
		}
		if (closures.size === 0 && failure !== undefined) return yield* Effect.fail(failure);
		return rootResolution(spec, ecosystem, closures, fallible, options);
	});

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
 * warning. The root fails only when it is resolved in none of them.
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

		for (const spec of specs) roots.push(yield* resolveRoot(state, spec, options));

		return {
			roots: [...roots, ...base.roots],
			packages: [...state.resolved.values()].toSorted(compareResolved(options.ecosystems)),
			warnings: state.warnings,
		};
	});
