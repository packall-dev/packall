import * as Result from "effect/Result";

import type { LockedEdge, LockedPackage, LockedRoot, LockedTree } from "@packall/core";
import { LockfileError, lockedKey } from "@packall/core";
import { LockfileFormat } from "../enums/lockfile-format.js";
import type { PypiEdgeMetadata } from "../metadata/core-metadata.js";
import { REQUIRES_LABEL } from "../metadata/core-metadata.js";
import { normalizeName } from "../names.js";
import type { UvLock, UvPackage } from "../schemas/locks.js";
import { decodeUvLock } from "../schemas/locks.js";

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

/** One dependency as a list holds it: a project's entry, or a workspace root's requirement. */
type Entry = {
	readonly name: string;
	readonly version?: string | undefined;
	readonly source?: Source | undefined;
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

/** A lock's projects by name, and what reading its edges found. */
type Graph = {
	readonly byName: ReadonlyMap<string, ReadonlyArray<UvPackage>>;
	readonly warnings: Set<string>;
	readonly incomplete: Set<string>;
	/** Set while the roots are read: the projects no index serves that they reach. */
	readonly unbundled?: Set<string>;
};

/**
 * Reads a `uv.lock`, already parsed from TOML.
 *
 * The roots are the dependencies of the workspace's members, with each
 * member's extras, and with `includeDev` its development groups and those of
 * a workspace root that is not a project. A dependency on another project on
 * disk, such as a member, is followed through to that project's
 * dependencies, and so is one on a project from git, a path or a URL, which
 * is named in a warning. A registry project's edges are its dependencies and
 * those of each extra the lock asks for it with.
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
	const graph: Graph = { byName: indexByName(all), warnings: new Set(), incomplete: new Set() };
	const unbundled = new Set<string>();
	const roots = rootsOf({ ...graph, unbundled }, originsOf(path, lock, options));
	const packages = reachedFrom(roots, packagesOf(graph, all));

	return {
		format: LockfileFormat.Uv,
		lockfileVersion: String(lock.version),
		path,
		importer: options.importer,
		packages,
		roots,
		warnings: [...graph.warnings],
		incomplete: [...graph.incomplete],
		refresh: "Run `uv lock` to bring the lockfile up to date.",
		unbundled: [...unbundled],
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
 * The project a dependency names. uv writes its version and source only
 * where the lock holds several projects of that name.
 */
const targetOf = (graph: Graph, entry: Entry): UvPackage | undefined => {
	const { source, version } = entry;
	const candidates = (graph.byName.get(normalizeName(entry.name)) ?? []).filter(
		(candidate) =>
			(source === undefined || sameSource(candidate.source, source)) &&
			(version === undefined || candidate.version === version),
	);
	return candidates.length === 1 ? candidates[0] : undefined;
};

/** The extras anything in the lock asks of each project. */
const extrasAskedOf = (
	graph: Graph,
	all: ReadonlyArray<UvPackage>,
): ReadonlyMap<UvPackage, ReadonlySet<string>> => {
	const asked = new Map<UvPackage, Set<string>>();
	for (const pkg of all) {
		const lists = listsOf(pkg, Object.keys(pkg["optional-dependencies"] ?? {}), true);
		for (const entry of lists.flatMap((list) => list.entries)) {
			const target = targetOf(graph, entry);
			if (target === undefined) continue;
			const extras = asked.get(target) ?? new Set();
			for (const extra of entry.extra ?? []) extras.add(extra);
			asked.set(target, extras);
		}
	}
	return asked;
};

/** Every registry project the lock pins, with its edges. */
const packagesOf = (
	graph: Graph,
	all: ReadonlyArray<UvPackage>,
): ReadonlyMap<string, LockedPackage<PypiEdgeMetadata>> => {
	const extrasAsked = extrasAskedOf(graph, all);
	const packages = new Map<string, LockedPackage<PypiEdgeMetadata>>();
	for (const pkg of all) {
		const { version } = pkg;
		if (!isRegistry(pkg) || version === undefined) continue;
		const name = normalizeName(pkg.name);
		const lists = listsOf(pkg, [...(extrasAsked.get(pkg) ?? [])], false);
		packages.set(lockedKey(name, version), {
			name,
			version,
			dependencies: mergeEdges(
				edgesOf(graph, `${name}==${version}`, lists, new Set(), DIRECT),
			),
		});
	}
	return packages;
};

/** The packages `roots` reach, so a package only another member needs is left out. */
const reachedFrom = (
	roots: ReadonlyArray<LockedRoot<PypiEdgeMetadata>>,
	packages: ReadonlyMap<string, LockedPackage<PypiEdgeMetadata>>,
): ReadonlyMap<string, LockedPackage<PypiEdgeMetadata>> => {
	const reached = new Map<string, LockedPackage<PypiEdgeMetadata>>();
	const queue = roots.map((root) => lockedKey(root.name, root.version));
	for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
		const pkg = packages.get(key);
		if (pkg === undefined || reached.has(key)) continue;
		reached.set(key, pkg);
		queue.push(...pkg.dependencies.map((edge) => lockedKey(edge.name, edge.version)));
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
	const lists = groups.map(([group, requirements]) => ({
		label: `group ${group}`,
		optional: true,
		entries: requirements.map(({ name, marker, extras }) => ({ name, marker, extra: extras })),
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

/** Either of two markers. An edge with none holds everywhere, and so does the merge. */
const eitherMarker = (a: string | undefined, b: string | undefined): string | undefined =>
	a === undefined || b === undefined ? undefined : a === b ? a : `(${a}) or (${b})`;

/**
 * One edge to each package, where several paths reach it. The merged edge
 * holds where any of them does, is optional only if all of them are, and asks
 * for every extra any of them asks for.
 */
const mergeEdges = (
	edges: ReadonlyArray<LockedEdge<PypiEdgeMetadata>>,
): ReadonlyArray<LockedEdge<PypiEdgeMetadata>> => {
	const merged = new Map<string, LockedEdge<PypiEdgeMetadata>>();
	for (const edge of edges) {
		const key = lockedKey(edge.name, edge.version);
		const seen = merged.get(key);
		merged.set(
			key,
			seen === undefined
				? edge
				: {
						...seen,
						optional: seen.optional && edge.optional,
						metadata: {
							...seen.metadata,
							extras: [
								...new Set([...seen.metadata.extras, ...edge.metadata.extras]),
							],
							marker: eitherMarker(seen.metadata.marker, edge.metadata.marker),
						},
					},
		);
	}
	return [...merged.values()];
};

/** What the path to a dependency list asks of the edges in it. */
type Via = { readonly marker: string | undefined; readonly optional: boolean };

const DIRECT: Via = { marker: undefined, optional: false };

/** Identifies one list of one project, so a path does not follow a list twice. */
const listKey = (pkg: UvPackage, list: DependencyList): string =>
	`${pkg.name}@${pkg.version ?? ""} ${list.label}`;

/** Both markers, where both are given. */
const bothMarkers = (a: string | undefined, b: string | undefined): string | undefined =>
	a === undefined ? b : b === undefined ? a : `(${a}) and (${b})`;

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
		list.entries.flatMap((entry) => edgesTo(graph, from, list, entry, visited, via)),
	);

const edgesTo = (
	graph: Graph,
	from: string,
	list: DependencyList,
	entry: Entry,
	visited: ReadonlySet<string>,
	via: Via,
): ReadonlyArray<LockedEdge<PypiEdgeMetadata>> => {
	const target = targetOf(graph, entry);
	if (target === undefined) {
		graph.incomplete.add(`${from} → ${entry.name}`);
		return [];
	}
	const marker = bothMarkers(via.marker, entry.marker);
	const optional = via.optional || list.optional;
	const { version } = target;
	if (isRegistry(target) && version !== undefined) {
		return [
			{
				name: normalizeName(target.name),
				version,
				requirement: version,
				optional: optional || marker !== undefined,
				label: list.label,
				metadata: { extras: entry.extra ?? [], marker, url: undefined },
			},
		];
	}
	graph.unbundled?.add(normalizeName(target.name));
	if (!isLocal(target)) {
		graph.warnings.add(
			`${target.name} is pinned from ${sourceKind(target.source)}, which no index serves — not bundled`,
		);
	}
	const unvisited = listsOf(target, entry.extra ?? [], false).filter(
		(each) => !visited.has(listKey(target, each)),
	);
	const path = new Set([...visited, ...unvisited.map((each) => listKey(target, each))]);
	return edgesOf(graph, from, unvisited, path, { marker, optional });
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
