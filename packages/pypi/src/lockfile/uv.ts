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

/**
 * Reads a `uv.lock`, already parsed from TOML.
 *
 * The roots are the dependencies of the projects on disk, every extra of each
 * included, and its development groups with `includeDev`. A dependency on
 * another project on disk, such as a workspace member, is followed through to
 * that project's dependencies. A registry project's edges are its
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
	const byName = new Map<string, Array<UvPackage>>();
	for (const pkg of all) {
		const name = normalizeName(pkg.name);
		byName.set(name, [...(byName.get(name) ?? []), pkg]);
	}

	// uv writes a dependency's version only where the lock holds several.
	const targetOf = (dependency: UvDependency): UvPackage | undefined => {
		const candidates = byName.get(normalizeName(dependency.name)) ?? [];
		if (dependency.version === undefined) {
			return candidates.length === 1 ? candidates[0] : undefined;
		}
		return candidates.find((candidate) => candidate.version === dependency.version);
	};

	// The extras anything in the lock asks of each project.
	const extrasAsked = new Map<UvPackage, Set<string>>();
	for (const pkg of all) {
		for (const { entries } of listsOf(
			pkg,
			Object.keys(pkg["optional-dependencies"] ?? {}),
			true,
		)) {
			for (const entry of entries) {
				const target = targetOf(entry);
				if (target === undefined || entry.extra === undefined) continue;
				const asked = extrasAsked.get(target) ?? new Set();
				for (const extra of entry.extra) asked.add(extra);
				extrasAsked.set(target, asked);
			}
		}
	}

	const warnings = new Set<string>();
	const incomplete = new Set<string>();

	const edgesOf = (
		from: string,
		lists: ReadonlyArray<DependencyList>,
		visited: Set<UvPackage>,
	): ReadonlyArray<LockedEdge<PypiEdgeMetadata>> =>
		lists.flatMap(({ label, optional, entries }) =>
			entries.flatMap((entry) => {
				const target = targetOf(entry);
				if (target === undefined) {
					incomplete.add(`${from} → ${entry.name}`);
					return [];
				}
				if (isLocal(target)) {
					if (visited.has(target)) return [];
					visited.add(target);
					return edgesOf(from, listsOf(target, entry.extra ?? [], false), visited);
				}
				if (sourceKind(target) !== "registry" || target.version === undefined) {
					warnings.add(
						`${target.name} is pinned from ${sourceKind(target)}, which no index serves — not bundled`,
					);
					return [];
				}
				return {
					name: normalizeName(target.name),
					version: target.version,
					requirement: target.version,
					optional: optional || entry.marker !== undefined,
					label,
					metadata: { extras: entry.extra ?? [], marker: entry.marker, url: undefined },
				};
			}),
		);

	const packages = new Map<string, LockedPackage<PypiEdgeMetadata>>();
	for (const pkg of all) {
		if (isLocal(pkg) || sourceKind(pkg) !== "registry" || pkg.version === undefined) continue;
		const name = normalizeName(pkg.name);
		const lists = listsOf(pkg, [...(extrasAsked.get(pkg) ?? [])], false);
		packages.set(lockedKey(name, pkg.version), {
			name,
			version: pkg.version,
			dependencies: edgesOf(`${name}==${pkg.version}`, lists, new Set()),
		});
	}

	const projects = all.filter(isLocal);
	const importer = options.importer === undefined ? undefined : cleanPath(options.importer);
	const members =
		importer === undefined
			? projects
			: projects.filter((project) => localPath(project) === importer);
	if (members.length === 0) {
		throw new LockfileError(
			path,
			importer === undefined
				? "it names no project on disk to take the dependencies of"
				: `it names no workspace member at ${importer}`,
		);
	}

	const roots = new Map<string, LockedRoot<PypiEdgeMetadata>>();
	for (const member of members) {
		const lists = listsOf(
			member,
			Object.keys(member["optional-dependencies"] ?? {}),
			options.includeDev,
		);
		for (const edge of edgesOf(member.name, lists, new Set([member]))) {
			const key = lockedKey(edge.name, edge.version);
			if (!roots.has(key)) roots.set(key, edge);
		}
	}

	return {
		format: LockfileFormat.Uv,
		lockfileVersion: String(lock.version),
		path,
		importer: options.importer,
		packages,
		roots: [...roots.values()],
		warnings: [...warnings],
		incomplete: [...incomplete],
		refresh: "Run `uv lock` to bring the lockfile up to date.",
	};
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
