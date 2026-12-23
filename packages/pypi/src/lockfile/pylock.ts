import * as Result from "effect/Result";

import type { LockedEdge, LockedPackage, LockedRoot, LockedTree } from "@packall/core";
import { LockfileError, lockedKey } from "@packall/core";
import { LockfileFormat } from "../enums/lockfile-format.js";
import type { PypiEdgeMetadata } from "../metadata/core-metadata.js";
import { REQUIRES_LABEL } from "../metadata/core-metadata.js";
import { normalizeName } from "../names.js";
import type { PylockPackage } from "../schemas/locks.js";
import { decodePylock } from "../schemas/locks.js";
import { bothMarkers, mergeEdges } from "./edges.js";

/** The edge to a pinned package, which holds where `marker` does. */
const edgeTo = (
	pkg: { readonly name: string; readonly version: string },
	marker: string | undefined,
): LockedEdge<PypiEdgeMetadata> => ({
	name: pkg.name,
	version: pkg.version,
	requirement: pkg.version,
	optional: marker !== undefined,
	label: REQUIRES_LABEL,
	metadata: { extras: [], marker, url: undefined },
});

/** Where a package no index serves comes from, or nothing for one an index serves. */
const unindexedSource = (pkg: PylockPackage): string | undefined => {
	if (pkg.vcs !== undefined) return "version control";
	if (pkg.directory !== undefined) return "a directory";
	if (pkg.archive !== undefined) return "an archive URL";
	if (pkg.version === undefined) return "a source with no version";
	return undefined;
};

/** An entry an index serves, with its name normalized and its version given. */
type IndexedEntry = PylockPackage & { readonly name: string; readonly version: string };

/**
 * The edges out of one entry. A dependency names its package by any key the
 * package has, so one named by its source alone is not matched; it is a root
 * either way. An edge holds where both entries install: the one it leaves,
 * which may be one of several of its version, and the one it reaches.
 */
const dependenciesOf = (
	pkg: IndexedEntry,
	byName: ReadonlyMap<string, ReadonlyArray<IndexedEntry>>,
): ReadonlyArray<LockedEdge<PypiEdgeMetadata>> =>
	(pkg.dependencies ?? []).flatMap((dependency) => {
		if (dependency.name === undefined) return [];
		return (byName.get(normalizeName(dependency.name)) ?? []).flatMap((candidate) =>
			(dependency.version === undefined || candidate.version === dependency.version) &&
			(dependency.marker === undefined || candidate.marker === dependency.marker)
				? edgeTo(candidate, bothMarkers(pkg.marker, candidate.marker))
				: [],
		);
	});

const indexByName = (
	indexed: ReadonlyArray<IndexedEntry>,
): ReadonlyMap<string, ReadonlyArray<IndexedEntry>> => {
	const byName = new Map<string, Array<IndexedEntry>>();
	for (const pkg of indexed) {
		const entries = byName.get(pkg.name);
		if (entries === undefined) byName.set(pkg.name, [pkg]);
		else entries.push(pkg);
	}
	return byName;
};

/**
 * One package for each version. PEP 751 lets one version appear in several
 * entries, each with its own marker and dependencies, so they share it.
 */
const packagesOf = (
	indexed: ReadonlyArray<IndexedEntry>,
): ReadonlyMap<string, LockedPackage<PypiEdgeMetadata>> => {
	const byName = indexByName(indexed);
	const packages = new Map<string, LockedPackage<PypiEdgeMetadata>>();
	for (const pkg of indexed) {
		const key = lockedKey(pkg.name, pkg.version);
		packages.set(key, {
			name: pkg.name,
			version: pkg.version,
			dependencies: mergeEdges([
				...(packages.get(key)?.dependencies ?? []),
				...dependenciesOf(pkg, byName),
			]),
		});
	}
	return packages;
};

/**
 * Reads a PEP 751 `pylock.toml`, already parsed from TOML.
 *
 * Every package an index serves is a root, with its `marker`, since the lock
 * need not say which packages the project asked for. A package's
 * `dependencies`, where the lock lists them, become its edges.
 */
export const parsePylock = (path: string, document: unknown): LockedTree<PypiEdgeMetadata> => {
	const decoded = decodePylock(document);
	if (Result.isFailure(decoded)) throw new LockfileError(path, decoded.failure.message);
	const lock = decoded.success;

	const [major] = lock["lock-version"].split(".");
	if (major !== "1") {
		throw new LockfileError(
			path,
			`lock-version ${lock["lock-version"]} is not one packall reads (1.x)`,
		);
	}

	const indexed: ReadonlyArray<IndexedEntry> = lock.packages.flatMap((pkg) =>
		unindexedSource(pkg) === undefined && pkg.version !== undefined
			? { ...pkg, name: normalizeName(pkg.name), version: pkg.version }
			: [],
	);
	const unindexed = lock.packages.filter((pkg) => unindexedSource(pkg) !== undefined);
	const warnings = unindexed.map(
		(pkg) =>
			`${pkg.name} is pinned from ${unindexedSource(pkg)}, which no index serves — not bundled`,
	);

	const packages = packagesOf(indexed);

	const roots: ReadonlyArray<LockedRoot<PypiEdgeMetadata>> = mergeEdges(
		indexed.map((pkg) => edgeTo(pkg, pkg.marker)),
	);
	const createdBy = lock["created-by"];

	return {
		format: LockfileFormat.Pylock,
		lockfileVersion: lock["lock-version"],
		path,
		packages,
		roots,
		warnings,
		incomplete: [],
		refresh:
			createdBy === undefined
				? "Write it again with the tool that wrote it."
				: `Write it again with ${createdBy}, which wrote it.`,
		unbundled: unindexed.map((pkg) => ({
			edge: edgeTo({ name: normalizeName(pkg.name), version: pkg.version ?? "" }, pkg.marker),
		})),
	};
};
