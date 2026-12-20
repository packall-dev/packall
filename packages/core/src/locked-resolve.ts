import * as Effect from "effect/Effect";

import type { RegistryAnswer } from "./candidates.js";
import { askRegistries } from "./candidates.js";
import type { Ecosystem } from "./ecosystem/ecosystem.js";
import { ecosystemOf, formatPackage, formatSpec } from "./ecosystem/ecosystems.js";
import { Phase } from "./enums/phase.js";
import type { BundlerError } from "./errors.js";
import { LockfileIncompleteError, LockfileOutOfDateError } from "./errors.js";
import { lockedKey } from "./lockfile/key.js";
import type { LockedEdge, LockedRoot, LockedTree } from "./lockfile/types.js";
import type { ResolveOptions } from "./options.js";
import * as Progress from "./progress.js";
import type { Registries } from "./registry.js";
import type {
	PackageKey,
	Reason,
	ResolutionWarning,
	ResolvedPackage,
	RootResolution,
} from "./resolve.js";
import { answerKey, keptByVersion, keyOf, recordResolved, resolveBeside } from "./resolve.js";
import type { PackageSpec } from "./spec.js";

// Locked resolution asks for no features. An ecosystem whose edges depend on
// them answers for that when it reads its lockfiles.
const LOCKED_FEATURES: ReadonlyArray<string> = [];
// What a lockfile reaches is followed for no one environment, which takes in
// every environment the run resolves for. `reachedIn` then follows it in each.
const LOCKED_ENVIRONMENT = undefined;

type LockedManifest = Pick<ResolvedPackage, "manifest" | "registry">;

export type LockedResolveOptions = ResolveOptions & {
	/**
	 * Direct dependency names declared by the accompanying package.json.
	 *
	 * When present, anything declared there but absent from the lockfile's roots
	 * means the two have drifted — which is exactly the silent-mismatch case this
	 * whole feature exists to catch, so it is reported rather than papered over.
	 */
	readonly declared?: ReadonlyArray<string> | undefined;
	/**
	 * Whether the input has version ranges to resolve instead of the lockfile,
	 * as a manifest does and a lockfile passed by itself does not. When false,
	 * neither a `LockfileIncompleteError` nor a `LockfileOutOfDateError`
	 * suggests `--lockfile off`. True by default.
	 */
	readonly resolvesFresh?: boolean | undefined;
	/**
	 * Specs to bundle beside the lockfile's graph.
	 *
	 * The lockfile pins none of them. Each resolves as it would in a run of its
	 * own, dependencies included, and the two graphs are merged by package key,
	 * so a package both reach is bundled once.
	 */
	readonly specs?: ReadonlyArray<PackageSpec> | undefined;
};

/** Each lock pins only its own ecosystem. Specs resolve independently beside all locks.
 * @since next
 */
export type LockedInput = Pick<LockedResolveOptions, "declared" | "resolvesFresh"> & {
	readonly ecosystem: string;
	readonly lockfile: LockedTree;
};

export const resolveLocks = (locks: readonly LockedInput[], options: LockedResolveOptions) =>
	Effect.gen(function* () {
		const { specs = [] } = options;
		const groups = locks.map(({ ecosystem, lockfile, declared, resolvesFresh }) => {
			const owner = ecosystemOf(ecosystem, options.ecosystems);
			const local = {
				...options,
				declared,
				resolvesFresh,
				ecosystems: { ...options.ecosystems, default: owner },
			};
			return { lockfile, local, roots: selectRoots(lockfile, local) };
		});
		yield* Progress.emit({
			_tag: "PhaseStarted",
			phase: Phase.Resolve,
			total: groups.reduce((total, g) => total + g.roots.length, specs.length),
		});
		const answers = new Map<string, RegistryAnswer>();
		const pinned = [];
		let count = 0;
		for (const { lockfile, local, roots } of groups) {
			const { resolution, fetched } = yield* resolvePins(
				lockfile,
				local,
				roots,
				options.ecosystems,
				answers,
				count,
			);
			pinned.push(resolution);
			count += fetched;
		}
		// Resolve ranges only after every pinned graph has fixed its registry answers.
		const resolution = yield* resolveBeside(
			specs,
			options,
			{
				roots: pinned.flatMap((group) => group.roots),
				packages: pinned.flatMap((group) => group.packages),
				warnings: pinned.flatMap((group) => group.warnings),
			},
			answers,
		);
		yield* Progress.emit({ _tag: "PhaseCompleted", phase: Phase.Resolve });
		return resolution;
	});

const resolvePins = (
	lock: LockedTree,
	options: LockedResolveOptions,
	roots: readonly LockedRoot[],
	ecosystems: ResolveOptions["ecosystems"],
	known: Map<string, RegistryAnswer>,
	offset: number,
) =>
	Effect.gen(function* () {
		const ecosystem = options.ecosystems.default;
		// Everything the lockfile can reach, before the platform filter has had a
		// say. Cheap — no network at all — and it is what decides the fetch list.
		const { reachable, missingSnapshots } = reachableKeys(lock, roots, (edge) =>
			ecosystem.followsEdge(edge, LOCKED_FEATURES, LOCKED_ENVIRONMENT),
		);

		const gap = findGaps(lock, roots, reachable, missingSnapshots, options);
		if (gap !== null) return yield* Effect.fail(gap);
		// Nothing here re-resolves a range. Handing these versions to `Resolve.walk`
		// instead would answer every *transitive* range with whatever is newest
		// today, so a lockfile pinning `tslib@2.6.0` would still gain a 2.8.1 that
		// CI never installed. The registry is asked only for what a lockfile does
		// not record.
		const { manifests, answers } = yield* fetchManifests(
			lock,
			reachable,
			options,
			ecosystems,
			offset,
		);

		const warnings: Array<ResolutionWarning> = lock.warnings.map((message) => ({ message }));
		const resolved = new Map<PackageKey, ResolvedPackage>();
		const seenWarnings = new Set<string>();

		const addWarning = (warning: ResolutionWarning): void => {
			const key = `${warning.from ?? ""}|${warning.message}`;
			if (seenWarnings.has(key)) return;
			seenWarnings.add(key);
			warnings.push(warning);
		};

		const rootResolutions: Array<RootResolution> = [];
		const reached = reachedIn(lock, roots, manifests, ecosystem);

		for (const root of roots) {
			const key = lockedKey(root.name, root.version);
			if (!manifests.has(key)) continue;

			const spec: PackageSpec = {
				name: root.name,
				selector: { _tag: "Exact", version: root.version },
				raw: `${root.name}@${root.version}`,
				...(ecosystem === ecosystems.default ? {} : { ecosystem: ecosystem.id }),
			};

			// A root is narrowed by platform as an edge is: the ecosystem decides
			// with the root and the package it pins.
			if (!includes(ecosystem, manifests, root)) continue;
			if (reached !== undefined && !reached.roots.has(root)) continue;

			const closure = walkLocked({
				lock,
				manifests,
				options,
				seed: root,
				display: ecosystems,
				rootSpec: formatSpec(spec, ecosystems),
				resolved,
				environments: reached?.packages,
				addWarning,
			});

			rootResolutions.push({
				spec,
				ecosystem: options.ecosystems.default.id,
				versions: [root.version],
				closures: new Map([[root.version, closure]]),
				closure,
				edge: root,
				...reached?.selection(root),
			});
		}

		for (const pkg of resolved.values()) {
			const deprecated = pkg.manifest.deprecated;
			if (deprecated !== undefined && deprecated !== "") {
				const printed = formatPackage(pkg, ecosystems);
				addWarning({
					from: printed,
					message: `${printed} is deprecated: ${deprecated}`,
				});
			}
		}

		for (const [name, answer] of answers) known.set(answerKey(ecosystem.id, name), answer);
		return {
			resolution: { roots: rootResolutions, packages: [...resolved.values()], warnings },
			fetched: manifests.size,
		};
	});

/** The single-lock counterpart of resolveLocks. */
export const resolveLocked = (lockfile: LockedTree, options: LockedResolveOptions) =>
	resolveLocks(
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

/* -------------------------------------------------------------------------- */
/* Roots                                                                      */
/* -------------------------------------------------------------------------- */

const missingOptionalSnapshot = (lock: LockedTree, edge: LockedEdge) =>
	edge.optional && edge.snapshot !== undefined && !lock.snapshots?.has(edge.snapshot);

/** Which of the project's direct dependencies this run should bundle. */
const selectRoots = (lock: LockedTree, options: LockedResolveOptions): ReadonlyArray<LockedRoot> =>
	lock.roots
		.filter(
			(root) =>
				!missingOptionalSnapshot(lock, root) &&
				options.ecosystems.default.followsEdge(root, LOCKED_FEATURES, LOCKED_ENVIRONMENT),
		)
		// Sorted so the artifact order is a property of the dependency set rather
		// than of which manager wrote the file.
		.toSorted((a, b) => (a.name === b.name ? 0 : a.name < b.name ? -1 : 1));

/** Check for gaps before fetching anything, or a partial lockfile could silently produce a smaller bundle. */
const findGaps = (
	lock: LockedTree,
	roots: ReadonlyArray<LockedRoot>,
	reachable: ReadonlySet<string>,
	missingSnapshots: ReadonlySet<string>,
	options: LockedResolveOptions,
): LockfileIncompleteError | null => {
	const { declared, resolvesFresh } = options;
	const remedy =
		lock.refresh ?? `Run \`${lock.format} install\` to bring the lockfile up to date.`;
	const incomplete = (missing: ReadonlyArray<string>, detail: string) =>
		new LockfileIncompleteError(lock.path, missing, detail, remedy, resolvesFresh ?? true);

	if (missingSnapshots.size > 0) {
		return incomplete(
			[...missingSnapshots],
			"it does not pin every required dependency snapshot",
		);
	}

	// A dependency added to package.json without re-running the install. The
	// commonest way the two drift, and the cheapest to detect.
	//
	// Checked against everything the roots reach rather than against the roots
	// alone, because the managers disagree about which blocks appear in the root
	// entry — pnpm's importers omit peers, npm's `packages[""]` includes them —
	// and a package the roots reach will be in the bundle either way.
	if (declared !== undefined && declared.length > 0) {
		const locked = pinnedNames(lock, roots, reachable, options);
		const missing = declared.filter((name) => !locked.has(name));
		if (missing.length > 0) {
			return incomplete(
				missing,
				`the manifest declares ${missing.length} ` +
					`dependenc${missing.length === 1 ? "y" : "ies"} it does not pin`,
			);
		}
	}

	// A required edge inside the file pointing at nothing the file pins.
	if (lock.incomplete.length > 0) {
		return incomplete(
			lock.incomplete,
			`${lock.incomplete.length} required ` +
				`dependenc${lock.incomplete.length === 1 ? "y is" : "ies are"} not pinned`,
		);
	}

	return null;
};

/** The names the run will bundle from the lockfile, and those it pins without bundling. */
const pinnedNames = (
	lock: LockedTree,
	roots: ReadonlyArray<LockedRoot>,
	reachable: ReadonlySet<string>,
	options: LockedResolveOptions,
): ReadonlySet<string> => {
	// A manifest may also declare an optional root as required. Its pin still explains that declaration.
	const skipped = lock.roots.filter((root) => missingOptionalSnapshot(lock, root));
	const names = new Set([...roots, ...skipped].map((root) => root.name));
	for (const key of reachable) {
		const pkg = lock.packages.get(key);
		if (pkg !== undefined) names.add(pkg.name);
	}
	for (const { from, edge } of lock.unbundled ?? []) {
		const reached = from === undefined || reachable.has(from);
		if (
			reached &&
			options.ecosystems.default.followsEdge(edge, LOCKED_FEATURES, LOCKED_ENVIRONMENT)
		) {
			names.add(edge.name);
		}
	}
	return names;
};

/* -------------------------------------------------------------------------- */
/* Reachability                                                               */
/* -------------------------------------------------------------------------- */

// Each walk expands a snapshot once, even when several share a published version.
const snapshotWalk = (lock: LockedTree) => {
	const packages = new Set<string>();
	const snapshots = new Set<string>();
	return (edge: LockedEdge) => {
		const seen = edge.snapshot === undefined ? packages : snapshots;
		const key = edge.snapshot ?? lockedKey(edge.name, edge.version);
		if (seen.has(key)) return [];
		seen.add(key);
		return edge.snapshot === undefined
			? (lock.packages.get(key)?.dependencies ?? [])
			: (lock.snapshots?.get(key) ?? []);
	};
};

const reachableKeys = (
	lock: LockedTree,
	roots: ReadonlyArray<LockedRoot>,
	follows: (edge: LockedEdge) => boolean,
) => {
	const missingSnapshots = new Set<string>();
	const dependenciesOf = snapshotWalk(lock);
	const reachable = new Set<string>();
	const queue: LockedEdge[] = [...roots];

	while (queue.length > 0) {
		const pin = queue.pop();
		if (pin === undefined) continue;
		if (pin.snapshot !== undefined && !lock.snapshots?.has(pin.snapshot)) {
			if (!pin.optional) missingSnapshots.add(pin.snapshot);
			continue;
		}
		reachable.add(lockedKey(pin.name, pin.version));

		for (const edge of dependenciesOf(pin)) {
			if (follows(edge)) queue.push(edge);
		}
	}

	return { reachable, missingSnapshots };
};

/* -------------------------------------------------------------------------- */
/* Metadata                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Fetches the published manifest for every pinned version, keyed as the
 * lockfile keys it.
 *
 * One packument per distinct *name*, not per version — a lockfile holding four
 * versions of `tslib` costs one request. Every pinned version that the registry
 * does not serve is collected and reported together, because "refresh your
 * lockfile" is a single action and finding out about the gaps one run at a time
 * would be miserable.
 */
const fetchManifests = (
	lock: LockedTree,
	reachable: ReadonlySet<string>,
	options: LockedResolveOptions,
	display: ResolveOptions["ecosystems"],
	offset: number,
): Effect.Effect<
	{
		readonly manifests: ReadonlyMap<string, LockedManifest>;
		/** The registry answer each manifest was read from, by package name. */
		readonly answers: ReadonlyMap<string, RegistryAnswer>;
	},
	BundlerError,
	Registries | Progress.Progress
> =>
	Effect.gen(function* () {
		const wanted = new Map<string, Array<string>>();
		for (const key of reachable) {
			const pkg = lock.packages.get(key);
			if (pkg === undefined) continue;
			const versions = wanted.get(pkg.name);
			if (versions === undefined) wanted.set(pkg.name, [pkg.version]);
			else versions.push(pkg.version);
		}

		const manifests = new Map<string, LockedManifest>();
		const answers = new Map<string, RegistryAnswer>();
		const missing: Array<{ name: string; version: string; detail: string; registry: string }> =
			[];

		const fetched = yield* Effect.forEach(
			[...wanted.entries()],
			([name, versions]) =>
				askRegistries(options.ecosystems.default.id, name, options.registryFallback).pipe(
					Effect.map((answer) => ({ name, versions, answer, asked: answer.registry })),
					// A package the registry has never heard of is the same problem as a
					// version it no longer serves, and belongs in the same report.
					Effect.catch((error) =>
						error._tag === "PackageNotFoundError"
							? Effect.succeed({
									name,
									versions,
									answer: null,
									asked: error.registry,
								})
							: Effect.fail(error),
					),
				),
			{ concurrency: options.concurrency },
		);

		for (const { name, versions, answer, asked: registry } of fetched) {
			if (answer !== null) answers.set(name, answer);

			for (const version of versions) {
				if (answer === null) {
					missing.push({ name, version, detail: "package not found", registry });
					continue;
				}

				const manifest = answer.packument.versions[version];
				if (manifest === undefined) {
					missing.push({
						name,
						version,
						registry,
						detail: describeAvailable(
							Object.keys(answer.packument.versions),
							options.ecosystems.default,
						),
					});
					continue;
				}

				manifests.set(lockedKey(name, version), { manifest, registry: answer.registry });
				yield* Progress.emit({
					_tag: "PackageResolved",
					...Progress.packageFields(
						{ ecosystem: options.ecosystems.default.id, name, version },
						display,
					),
					resolvedCount: offset + manifests.size,
					pendingCount: reachable.size - manifests.size,
				});
			}
		}

		const [first] = missing;
		if (first !== undefined) {
			return yield* Effect.fail(
				new LockfileOutOfDateError(
					lock.path,
					first.registry,
					missing,
					options.resolvesFresh ?? true,
				),
			);
		}

		return { manifests, answers };
	});

const describeAvailable = (available: ReadonlyArray<string>, ecosystem: Ecosystem): string => {
	const recent = available.toSorted((a, b) => ecosystem.compareVersions(a, b)).slice(-3);
	return recent.length === 0
		? "no published versions"
		: `no longer published (latest: ${recent.join(", ")})`;
};

/* -------------------------------------------------------------------------- */
/* The walk                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Collects one root's closure by following locked edges.
 *
 * Pure and synchronous — every manifest is already in hand — so a per-root
 * closure costs nothing beyond the traversal, which is what makes `per-spec`
 * layout as cheap here as it is for a range-resolved run.
 */
const walkLocked = (input: {
	readonly lock: LockedTree;
	readonly manifests: ReadonlyMap<string, LockedManifest>;
	readonly options: LockedResolveOptions;
	readonly seed: LockedRoot;
	readonly rootSpec: string;
	readonly display: ResolveOptions["ecosystems"];
	readonly resolved: Map<PackageKey, ResolvedPackage>;
	readonly environments: ReadonlyMap<string, ReadonlyArray<string>> | undefined;
	readonly addWarning: (warning: ResolutionWarning) => void;
}): ReadonlyArray<PackageKey> => {
	const ecosystems = input.display;
	const ecosystem = input.options.ecosystems.default;
	const closure = new Set<PackageKey>();
	const dependenciesOf = snapshotWalk(input.lock);
	const queue: Array<{ pin: LockedEdge; reason: Reason }> = [
		{ pin: input.seed, reason: { _tag: "Root", spec: input.rootSpec } },
	];

	while (queue.length > 0) {
		const next = queue.pop();
		if (next === undefined) continue;

		const packageKey = lockedKey(next.pin.name, next.pin.version);
		const fetched = input.manifests.get(packageKey);
		const locked = input.lock.packages.get(packageKey);
		if (fetched === undefined || locked === undefined) continue;

		const pkg = {
			ecosystem: ecosystem.id,
			name: locked.name,
			version: locked.version,
		};
		const key = keyOf(pkg);
		const environments = input.environments?.get(packageKey);
		recordResolved(
			input.resolved,
			key,
			{ ...pkg, ...fetched, ...(environments === undefined ? {} : { environments }) },
			next.reason,
		);

		closure.add(key);

		const from = formatPackage(pkg, ecosystems);

		for (const edge of dependenciesOf(next.pin)) {
			if (missingOptionalSnapshot(input.lock, edge)) continue;
			if (!ecosystem.followsEdge(edge, LOCKED_FEATURES, LOCKED_ENVIRONMENT)) continue;

			const target = lockedKey(edge.name, edge.version);
			if (!input.manifests.has(target)) continue;

			if (!includes(ecosystem, input.manifests, edge)) {
				const skipped = formatPackage(
					{ ecosystem: pkg.ecosystem, name: edge.name, version: edge.version },
					ecosystems,
				);
				input.addWarning({
					from,
					message: `Skipped ${edge.label} ${skipped} — it does not build for the selected platforms.`,
				});
				continue;
			}

			// Each edge to it may hold somewhere, yet no one environment follows them all.
			if (input.environments !== undefined && !input.environments.has(target)) continue;

			queue.push({ pin: edge, reason: { _tag: "Edge", from, label: edge.label } });
		}
	}

	return [...closure];
};

const recordEnvironment = <Key>(held: Map<Key, string[]>, key: Key, environment: string) => {
	const names = held.get(key);
	if (names === undefined) held.set(key, [environment]);
	else names.push(environment);
};

/**
 * Track each root edge separately from the packages it reaches. A package
 * can also be reached through another root in a different environment.
 * Returns `undefined` where the ecosystem has one environment for all.
 */
const reachedIn = (
	lock: LockedTree,
	roots: ReadonlyArray<LockedRoot>,
	manifests: ReadonlyMap<string, LockedManifest>,
	ecosystem: Ecosystem,
) => {
	const all = ecosystem.environments();
	const named = all.flatMap((environment) => environment ?? []);
	if (named.length < all.length) return undefined;
	const reached = new Map<string, Array<string>>();
	const direct = new Map<LockedRoot, Array<string>>();
	// Repeated references still produce separate roots, but share one edge's selection.
	const distinctRoots = [...new Set(roots)];
	for (const environment of named) {
		const follows = (edge: LockedEdge) =>
			ecosystem.followsEdge(edge, LOCKED_FEATURES, environment) &&
			includes(ecosystem, manifests, edge);
		const selected = distinctRoots.filter(follows);
		for (const root of selected) recordEnvironment(direct, root, environment);
		for (const key of reachableKeys(lock, selected, follows).reachable) {
			recordEnvironment(reached, key, environment);
		}
	}
	return {
		packages: reached,
		roots: direct,
		selection(root: LockedRoot) {
			const held = direct.get(root);
			if (held === undefined || held.length === named.length) return undefined;
			return { [keptByVersion]: new Map([[root.version, held]]) };
		},
	};
};

/** Whether the ecosystem keeps the package a locked edge pins, for the run's platforms. */
const includes = (
	ecosystem: Ecosystem,
	manifests: ReadonlyMap<string, LockedManifest>,
	edge: LockedEdge,
): boolean => {
	const fetched = manifests.get(lockedKey(edge.name, edge.version));
	return fetched !== undefined && ecosystem.includes(edge, fetched.manifest);
};
