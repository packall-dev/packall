import * as Result from "effect/Result";

import type { LockedEdge, LockedPackage, LockedRoot, LockedTree } from "@packall/core";
import { LockfileError, lockedKey } from "@packall/core";
import { LockfileFormat } from "../enums/lockfile-format.js";
import type { PypiEdgeMetadata } from "../metadata/core-metadata.js";
import { REQUIRES_LABEL } from "../metadata/core-metadata.js";
import { normalizeName } from "../names.js";
import type { UvLock, UvPackage } from "../schemas/locks.js";
import { decodeUvLock } from "../schemas/locks.js";
import { parseSpecifier, satisfies } from "../versions.js";
import { bothMarkers, mergeEdges } from "./edges.js";

/** How a `uv.lock` is read. */
export type UvLockOptions = {
	/**
	 * The workspace member whose dependencies are the roots, as its path
	 * relative to the lock. Absent, every member of the workspace.
	 */
	readonly importer?: string | undefined;
	/** Whether development groups are roots too. */
	readonly includeDev: boolean;
};

/** Sources uv reads from disk, whose projects are not bundled but whose dependencies are. */
const LOCAL_SOURCES: ReadonlySet<string> = new Set(["editable", "virtual", "directory"]);

type Source = Readonly<Record<string, unknown>>;

const sourceKind = (source: Source): string => Object.keys(source)[0] ?? "unknown";

const isLocal = (pkg: UvPackage): boolean => LOCAL_SOURCES.has(sourceKind(pkg.source));

const isRegistry = (pkg: UvPackage): boolean => sourceKind(pkg.source) === "registry";

/** A path as `uv.lock` spells it, without a leading `./` or a trailing `/`. */
const cleanPath = (path: string): string =>
	path.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "") || ".";

/** Where a project on disk sits relative to the lock. */
const localPath = (pkg: UvPackage): string | undefined => {
	const path = pkg.source[sourceKind(pkg.source)];
	return typeof path === "string" ? cleanPath(path) : undefined;
};

/**
 * One dependency as a list holds it. A project's entry names a version and a
 * source where the lock holds several projects of the name; a workspace
 * root's requirement has `specifiers` instead: its own, or its overrides',
 * any of which a pinned version may satisfy.
 */
type Entry = {
	readonly name: string;
	readonly version?: string | undefined;
	readonly source?: Source | undefined;
	readonly specifiers?: ReadonlyArray<string> | undefined;
	readonly marker?: string | undefined;
	readonly extra?: ReadonlyArray<string> | undefined;
};

/** One dependency list, and the label its edges carry. */
type DependencyList = {
	readonly label: string;
	readonly optional: boolean;
	readonly entries: ReadonlyArray<Entry>;
};

/** Where roots come from: a project on disk, or a workspace root that is not one. */
type Origin = {
	readonly name: string;
	readonly lists: ReadonlyArray<DependencyList>;
	readonly visited: ReadonlySet<string>;
};

/** What reading some edges found: warnings, dependencies the lock does not pin, and projects no index serves. */
type Found = {
	readonly warnings: Set<string>;
	readonly incomplete: Set<string>;
	/** The edges to projects no index serves, which are not bundled. */
	readonly unbundled: Array<LockedEdge<PypiEdgeMetadata>>;
};

const nothingFound = (): Found => ({
	warnings: new Set(),
	incomplete: new Set(),
	unbundled: [],
});

/** A lock's projects by name, and where reading the current edges reports what it finds. */
type Graph = {
	readonly byName: ReadonlyMap<string, ReadonlyArray<UvPackage>>;
	readonly found: Found;
};

/** A registry project's locked package, and what reading its edges found. */
type Pinned = { readonly pkg: LockedPackage<PypiEdgeMetadata>; readonly found: Found };

/**
 * Reads a `uv.lock`, already parsed from TOML.
 *
 * The roots are the dependencies of the workspace's members, with each
 * member's extras, and with `includeDev` its development groups and those of
 * a workspace root that is not a project. A dependency on another project on
 * disk, such as a member, is followed through to that project's
 * dependencies, and so is one on a project from git, a path or a URL, which
 * is named in a warning. A registry project's edges are its dependencies and
 * those of each extra that what the roots reach asks of it. The packages, and
 * what reading them found, are those the roots reach.
 */
export const parseUvLock = (
	path: string,
	document: unknown,
	options: UvLockOptions,
): LockedTree<PypiEdgeMetadata> => {
	const decoded = decodeUvLock(document);
	if (Result.isFailure(decoded)) throw new LockfileError(path, decoded.failure.message);
	const lock = decoded.success;
	if (lock.version !== 1) {
		throw new LockfileError(path, `version ${lock.version} is not one packall reads (1)`);
	}

	const all = lock.package ?? [];
	const byName = indexByName(all);
	const origins = originsOf(path, lock, options);
	const atRoots = nothingFound();
	const roots = rootsOf({ byName, found: atRoots }, origins);
	const reached = closureOf(path, byName, all, roots);
	const found = [atRoots, ...[...reached.values()].map((each) => each.found)];
	const every = (pick: (each: Found) => Set<string>) => [
		...new Set(found.flatMap((each) => Array.from(pick(each)))),
	];

	return {
		format: LockfileFormat.Uv,
		lockfileVersion: String(lock.version),
		path,
		importer: options.importer,
		packages: new Map([...reached].map(([key, each]) => [key, each.pkg])),
		roots,
		warnings: every((each) => each.warnings),
		incomplete: every((each) => each.incomplete),
		refresh: "Run `uv lock` to bring the lockfile up to date.",
		unbundled: [
			...mergeEdges(atRoots.unbundled).map((edge) => ({ edge })),
			...[...reached].flatMap(([from, each]) =>
				mergeEdges(each.found.unbundled).map((edge) => ({ from, edge })),
			),
		],
	};
};

const indexByName = (
	all: ReadonlyArray<UvPackage>,
): ReadonlyMap<string, ReadonlyArray<UvPackage>> => {
	const byName = new Map<string, Array<UvPackage>>();
	for (const pkg of all) {
		const name = normalizeName(pkg.name);
		byName.set(name, [...(byName.get(name) ?? []), pkg]);
	}
	return byName;
};

const sameSource = (a: Source, b: Source): boolean => {
	const kind = sourceKind(b);
	return sourceKind(a) === kind && JSON.stringify(a[kind]) === JSON.stringify(b[kind]);
};

/**
 * The projects a dependency names: the one its version and source pick, or
 * for a workspace root's requirement, each version its specifier admits.
 */
const targetsOf = (graph: Graph, entry: Entry): ReadonlyArray<UvPackage> => {
	const { source, version } = entry;
	const candidates = (graph.byName.get(normalizeName(entry.name)) ?? []).filter(
		(candidate) =>
			(source === undefined || sameSource(candidate.source, source)) &&
			(version === undefined || candidate.version === version),
	);
	if (entry.specifiers === undefined) return candidates.length === 1 ? candidates : [];
	const specifiers = entry.specifiers
		.map(parseSpecifier)
		.filter((specifier) => specifier !== undefined);
	return candidates.filter(
		({ version: pinned }) =>
			pinned !== undefined && specifiers.some((specifier) => satisfies(pinned, specifier)),
	);
};

/** The extras `edges` ask of each package they reach, by its key. */
const extrasOn = (
	edges: ReadonlyArray<LockedEdge<PypiEdgeMetadata>>,
): ReadonlyMap<string, ReadonlySet<string>> => {
	const asked = new Map<string, Set<string>>();
	for (const edge of edges) {
		const key = lockedKey(edge.name, edge.version);
		const extras = asked.get(key) ?? new Set();
		for (const extra of edge.metadata.extras) extras.add(extra);
		asked.set(key, extras);
	}
	return asked;
};

/** Each package and its extras, as one string, to tell when asking for extras has settled. */
const askedText = (asked: ReadonlyMap<string, ReadonlySet<string>>): string =>
	[...asked]
		.map(([key, extras]) => `${key}[${[...extras].toSorted().join(",")}]`)
		.toSorted()
		.join(" ");

/**
 * The registry packages `roots` reach, each with the extras that what they
 * reach asks of it. An extra can reach a package that asks another extra, so
 * this reads the lock again until the extras asked settle.
 */
const closureOf = (
	path: string,
	byName: Graph["byName"],
	all: ReadonlyArray<UvPackage>,
	roots: ReadonlyArray<LockedRoot<PypiEdgeMetadata>>,
): ReadonlyMap<string, Pinned> => {
	let asked = extrasOn(roots);
	for (;;) {
		const reached = reachedFrom(roots, packagesOf(path, byName, all, asked));
		const next = extrasOn([
			...roots,
			...[...reached.values()].flatMap((each) => each.pkg.dependencies),
		]);
		if (askedText(next) === askedText(asked)) return reached;
		asked = next;
	}
};
/**
 * Every registry project the lock pins, with its edges and those of the extras
 * `asked` asks of it. Two projects of one
 * name and version from different indexes are refused: the run reads one
 * index, so it cannot tell which files the lock means.
 */
const packagesOf = (
	path: string,
	byName: Graph["byName"],
	all: ReadonlyArray<UvPackage>,
	asked: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, Pinned> => {
	const packages = new Map<string, Pinned>();
	for (const pkg of all) {
		const { version } = pkg;
		if (!isRegistry(pkg) || version === undefined) continue;
		const name = normalizeName(pkg.name);
		const key = lockedKey(name, version);
		if (packages.has(key)) {
			throw new LockfileError(
				path,
				`it pins ${name} ${version} from two indexes, and packall reads one`,
			);
		}
		const graph: Graph = { byName, found: nothingFound() };
		const lists = listsOf(pkg, [...(asked.get(key) ?? [])], false);
		const from = `${name}==${version}`;
		packages.set(key, {
			pkg: {
				name,
				version,
				dependencies: mergeEdges(edgesOf(graph, from, lists, new Set(), DIRECT)),
			},
			found: graph.found,
		});
	}
	return packages;
};

/** The packages `roots` reach, so a package only another member needs is left out. */
const reachedFrom = (
	roots: ReadonlyArray<LockedRoot<PypiEdgeMetadata>>,
	packages: ReadonlyMap<string, Pinned>,
): ReadonlyMap<string, Pinned> => {
	const reached = new Map<string, Pinned>();
	const queue = roots.map((root) => lockedKey(root.name, root.version));
	for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
		const pinned = packages.get(key);
		if (pinned === undefined || reached.has(key)) continue;
		reached.set(key, pinned);
		queue.push(...pinned.pkg.dependencies.map((edge) => lockedKey(edge.name, edge.version)));
	}
	return reached;
};

/**
 * Where the roots come from: the member at `importer`, or every member of
 * the workspace and, with `includeDev`, the groups of a workspace root that is
 * not a project. A lock with no `[manifest]` has one member, at the lock.
 */
const originsOf = (path: string, lock: UvLock, options: UvLockOptions): ReadonlyArray<Origin> => {
	const { importer, includeDev } = options;
	const projects = (lock.package ?? []).filter(isLocal);
	const names = lock.manifest?.members?.map(normalizeName);
	const at = importer === undefined ? undefined : cleanPath(importer);
	const members = projects.filter((project) =>
		at === undefined && names !== undefined
			? names.includes(normalizeName(project.name))
			: localPath(project) === (at ?? "."),
	);
	const origins = [
		...members.map((member) => memberOrigin(member, includeDev)),
		...(at === undefined && includeDev ? workspaceOrigin(lock) : []),
	];
	if (origins.length > 0) return origins;
	throw new LockfileError(
		path,
		at === undefined
			? "it names no project on disk to take the dependencies of"
			: `it names no workspace member at ${at}`,
	);
};

const memberOrigin = (member: UvPackage, includeDev: boolean): Origin => {
	const lists = listsOf(member, Object.keys(member["optional-dependencies"] ?? {}), includeDev);
	return {
		name: member.name,
		lists,
		visited: new Set(lists.map((list) => listKey(member, list))),
	};
};

/** The development groups of a workspace root that is not a project, which `[manifest]` records. */
const workspaceOrigin = (lock: UvLock): ReadonlyArray<Origin> => {
	const groups = Object.entries(lock.manifest?.["dependency-groups"] ?? {});
	if (groups.length === 0) return [];
	// The overrides on a project replace every requirement on it, the group's
	// too. Where each version installs is what the lock resolved, in the
	// version's `resolution-markers`, not the override's marker, and an override
	// for an environment the lock did not resolve pins nothing.
	const overrides = new Map<string, Array<string>>();
	for (const override of lock.manifest?.overrides ?? []) {
		const name = normalizeName(override.name);
		overrides.set(name, [...(overrides.get(name) ?? []), override.specifier ?? ""]);
	}
	const lists = groups.map(([group, requirements]) => ({
		label: `group ${group}`,
		optional: true,
		entries: requirements.map(({ name, specifier, marker, extras }) => ({
			name,
			specifiers: overrides.get(normalizeName(name)) ?? [specifier ?? ""],
			marker,
			extra: extras,
		})),
	}));
	return [{ name: "the workspace root", lists, visited: new Set() }];
};

/** The edges out of every origin, one to each pinned package. */
const rootsOf = (
	graph: Graph,
	origins: ReadonlyArray<Origin>,
): ReadonlyArray<LockedRoot<PypiEdgeMetadata>> =>
	mergeEdges(
		origins.flatMap((origin) =>
			edgesOf(graph, origin.name, origin.lists, origin.visited, DIRECT),
		),
	);

/** What the path to a dependency list asks of the edges in it. */
type Via = { readonly marker: string | undefined; readonly optional: boolean };

const DIRECT: Via = { marker: undefined, optional: false };

/** Identifies one list of one project, so a path does not follow a list twice. */
const listKey = (pkg: UvPackage, list: DependencyList): string =>
	`${pkg.name}@${pkg.version ?? ""} ${list.label}`;

/** Where one of several versions of a project installs, as its `resolution-markers` say. */
const forkMarker = (pkg: UvPackage): string | undefined => {
	const markers = pkg["resolution-markers"] ?? [];
	return markers.length <= 1 ? markers[0] : markers.map((marker) => `(${marker})`).join(" or ");
};

/**
 * The edges of `lists`, out of the project `from` names. A dependency on a
 * project no index serves is followed through to that project's own, and
 * keeps the marker and optionality of the path to it. `visited` holds the
 * lists already on the path, so a cycle ends and another path is still
 * followed.
 */
const edgesOf = (
	graph: Graph,
	from: string,
	lists: ReadonlyArray<DependencyList>,
	visited: ReadonlySet<string>,
	via: Via,
): ReadonlyArray<LockedEdge<PypiEdgeMetadata>> =>
	lists.flatMap((list) =>
		list.entries.flatMap((entry) => {
			const targets = targetsOf(graph, entry);
			// A requirement with a marker may hold in no environment the lock was
			// resolved for, so a lock that pins nothing for it is not partial.
			const unresolved = entry.specifiers !== undefined && entry.marker !== undefined;
			if (targets.length === 0 && !unresolved) {
				graph.found.incomplete.add(`${from} → ${entry.name}`);
			}
			const marker = bothMarkers(via.marker, entry.marker);
			const optional = via.optional || list.optional;
			return targets.flatMap((target) =>
				edgesTo(graph, from, list, entry, target, visited, {
					// A requirement names no version, so the version uv chose holds
					// only where the lock resolved it.
					marker:
						entry.specifiers === undefined
							? marker
							: bothMarkers(marker, forkMarker(target)),
					optional,
				}),
			);
		}),
	);

/** The edge to `target`, or for a project no index serves, the edges through it. */
const edgesTo = (
	graph: Graph,
	from: string,
	list: DependencyList,
	entry: Entry,
	target: UvPackage,
	visited: ReadonlySet<string>,
	via: Via,
): ReadonlyArray<LockedEdge<PypiEdgeMetadata>> => {
	const { marker, optional } = via;
	const version = target.version ?? "";
	const edge: LockedEdge<PypiEdgeMetadata> = {
		name: normalizeName(target.name),
		version,
		requirement: version,
		optional: optional || marker !== undefined,
		label: list.label,
		metadata: { extras: entry.extra ?? [], marker, url: undefined },
	};
	if (isRegistry(target) && target.version !== undefined) return [edge];
	graph.found.unbundled.push(edge);
	if (!isLocal(target)) {
		graph.found.warnings.add(
			`${target.name} is pinned from ${sourceKind(target.source)}, which no index serves — not bundled`,
		);
	}
	const unvisited = listsOf(target, entry.extra ?? [], false).filter(
		(each) => !visited.has(listKey(target, each)),
	);
	const path = new Set([...visited, ...unvisited.map((each) => listKey(target, each))]);
	return edgesOf(graph, from, unvisited, path, via);
};

/**
 * A project's dependencies, those of each of `extras`, and with `dev` its
 * development groups. An extra's and a group's edges are optional, as the
 * project installs without them.
 */
const listsOf = (
	pkg: UvPackage,
	extras: ReadonlyArray<string>,
	dev: boolean,
): ReadonlyArray<DependencyList> => {
	const optional = pkg["optional-dependencies"] ?? {};
	const groups = dev ? Object.entries(pkg["dev-dependencies"] ?? {}) : [];
	return [
		{ label: REQUIRES_LABEL, optional: false, entries: pkg.dependencies ?? [] },
		...extras.map((extra) => ({
			label: `extra ${extra}`,
			optional: true,
			entries: optional[extra] ?? [],
		})),
		...groups.map(([group, entries]) => ({ label: `group ${group}`, optional: true, entries })),
	];
};
