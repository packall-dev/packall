import * as Result from "effect/Result";

import type { LockedEdge, LockedPackage, LockedRoot, LockedTree } from "@packall/core";
import { LockfileError, lockedKey } from "@packall/core";
import { LockfileFormat } from "../enums/lockfile-format.js";
import type { PypiEdgeMetadata } from "../metadata/core-metadata.js";
import { REQUIRES_LABEL } from "../metadata/core-metadata.js";
import { normalizeName } from "../names.js";
import type { UvDependency, UvPackage } from "../schemas/locks.js";
import { decodeUvLock } from "../schemas/locks.js";

/** How a `uv.lock` is read. */
export type UvLockOptions = {
	/**
	 * The workspace member whose dependencies are the roots, as its path
	 * relative to the lock. Absent, every project on disk the lock names.
	 */
	readonly importer?: string | undefined;
	/** Whether a project's `dev-dependencies` groups are roots too. */
	readonly includeDev: boolean;
};

/** Sources uv reads from disk, whose projects are not bundled but whose dependencies are. */
const LOCAL_SOURCES: ReadonlySet<string> = new Set(["editable", "virtual", "directory"]);

const sourceKind = (pkg: UvPackage): string => Object.keys(pkg.source)[0] ?? "unknown";

const isLocal = (pkg: UvPackage): boolean => LOCAL_SOURCES.has(sourceKind(pkg));

/** A path as `uv.lock` spells it, without a leading `./` or a trailing `/`. */
const cleanPath = (path: string): string =>
	path.replace(/^(?:\.\/)+/, "").replace(/\/+$/, "") || ".";

/** Where a project on disk sits relative to the lock. */
const localPath = (pkg: UvPackage): string | undefined => {
	const path = pkg.source[sourceKind(pkg)];
	return typeof path === "string" ? cleanPath(path) : undefined;
};

/** One dependency list of a project, and the label its edges carry. */
type DependencyList = {
	readonly label: string;
	readonly optional: boolean;
	readonly entries: ReadonlyArray<UvDependency>;
};

/** A lock's projects by name, and what reading its edges found wrong. */
type Graph = {
	readonly byName: ReadonlyMap<string, ReadonlyArray<UvPackage>>;
	readonly warnings: Set<string>;
	readonly incomplete: Set<string>;
};

/**
 * Reads a `uv.lock`, already parsed from TOML.
 *
 * The roots are the dependencies of the projects on disk, with each project's
 * extras, and with `includeDev` its development groups. A dependency on
 * another project on disk, such as a workspace member, is followed through to
 * that project's dependencies, and so is one on a project from git, a path or
 * a URL, which is named in a warning. A registry project's edges are its
 * dependencies and those of each extra the lock asks for it with.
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
	const packages = packagesOf(graph, all);
	const roots = rootsOf(graph, membersOf(path, all, options.importer), options.includeDev);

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

/** The project a dependency names. uv writes its version only where the lock holds several. */
const targetOf = (graph: Graph, dependency: UvDependency): UvPackage | undefined => {
	const candidates = graph.byName.get(normalizeName(dependency.name)) ?? [];
	if (dependency.version === undefined) {
		return candidates.length === 1 ? candidates[0] : undefined;
	}
	return candidates.find((candidate) => candidate.version === dependency.version);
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
		if (sourceKind(pkg) !== "registry" || version === undefined) continue;
		const name = normalizeName(pkg.name);
		const lists = listsOf(pkg, [...(extrasAsked.get(pkg) ?? [])], false);
		packages.set(lockedKey(name, version), {
			name,
			version,
			dependencies: edgesOf(graph, `${name}==${version}`, lists, new Set(), DIRECT),
		});
	}
	return packages;
};

/** The projects on disk whose dependencies are the roots: the one at `importer`, or all of them. */
const membersOf = (
	path: string,
	all: ReadonlyArray<UvPackage>,
	importer: string | undefined,
): ReadonlyArray<UvPackage> => {
	const projects = all.filter(isLocal);
	const at = importer === undefined ? undefined : cleanPath(importer);
	const members =
		at === undefined ? projects : projects.filter((project) => localPath(project) === at);
	if (members.length > 0) return members;
	throw new LockfileError(
		path,
		at === undefined
			? "it names no project on disk to take the dependencies of"
			: `it names no workspace member at ${at}`,
	);
};

/** The edges out of `members`, each pinned package once, the first edge to it kept. */
const rootsOf = (
	graph: Graph,
	members: ReadonlyArray<UvPackage>,
	includeDev: boolean,
): ReadonlyArray<LockedRoot<PypiEdgeMetadata>> => {
	const roots = new Map<string, LockedRoot<PypiEdgeMetadata>>();
	for (const member of members) {
		const lists = listsOf(
			member,
			Object.keys(member["optional-dependencies"] ?? {}),
			includeDev,
		);
		const visited = new Set(lists.map((list) => listKey(member, list)));
		for (const edge of edgesOf(graph, member.name, lists, visited, DIRECT)) {
			const key = lockedKey(edge.name, edge.version);
			if (!roots.has(key)) roots.set(key, edge);
		}
	}
	return [...roots.values()];
};

/** What the path to a dependency list asks of the edges in it. */
type Via = { readonly marker: string | undefined; readonly optional: boolean };

const DIRECT: Via = { marker: undefined, optional: false };

/** Identifies one list of one project, so a project reached twice is followed once per list. */
const listKey = (pkg: UvPackage, list: DependencyList): string =>
	`${pkg.name}@${pkg.version ?? ""} ${list.label}`;

/** Both markers, where both are given. */
const bothMarkers = (a: string | undefined, b: string | undefined): string | undefined =>
	a === undefined ? b : b === undefined ? a : `(${a}) and (${b})`;

/**
 * The edges of `lists`, out of the project `from` names. A dependency on a
 * project no index serves is followed through to that project's own, each of
 * its lists once, and keeps the marker and optionality of the path to it.
 */
const edgesOf = (
	graph: Graph,
	from: string,
	lists: ReadonlyArray<DependencyList>,
	visited: Set<string>,
	via: Via,
): ReadonlyArray<LockedEdge<PypiEdgeMetadata>> =>
	lists.flatMap((list) =>
		list.entries.flatMap((entry) => edgesTo(graph, from, list, entry, visited, via)),
	);

const edgesTo = (
	graph: Graph,
	from: string,
	list: DependencyList,
	entry: UvDependency,
	visited: Set<string>,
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
	if (sourceKind(target) === "registry" && version !== undefined) {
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
	if (!isLocal(target)) {
		graph.warnings.add(
			`${target.name} is pinned from ${sourceKind(target)}, which no index serves — not bundled`,
		);
	}
	const unvisited = listsOf(target, entry.extra ?? [], false).filter((each) => {
		const key = listKey(target, each);
		if (visited.has(key)) return false;
		visited.add(key);
		return true;
	});
	return edgesOf(graph, from, unvisited, visited, { marker, optional });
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
