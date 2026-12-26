import semver from "semver";
import { parseAllDocuments } from "yaml";

import type { LockedEdge, LockedTree } from "@packall/core";
import { LockfileError, isRecord, lockedKey } from "@packall/core";
import { parseDependencyTarget } from "../dependency-range.js";
import type { NpmEdgeMetadata } from "../enums/edge-kind.js";
import { EdgeKind, LockedRootKind } from "../enums/edge-kind.js";
import { LockfileFormat } from "../enums/lockfile-format.js";
import { describeError } from "./json.js";
import {
	fieldByRootKind,
	lockedEdge,
	lockedRoot,
	notCovered,
	TreeBuilder,
} from "./tree-builder.js";

type PnpmReference = {
	readonly name: string;
	readonly version: string;
};

/** pnpm never records peer dependencies against an importer. */
const ROOT_KINDS = [LockedRootKind.Prod, LockedRootKind.Optional, LockedRootKind.Dev] as const;

const PROJECT_FIELDS = ROOT_KINDS.map((kind) => fieldByRootKind[kind]);
const MANAGER_FIELDS = ["packageManagerDependencies", "configDependencies"] as const;

const snapshotTable = (root: Record<string, unknown>, version: string) => {
	if (isRecord(root["snapshots"])) return root["snapshots"];
	// Before v9, packages held both resolution metadata and the dependency graph.
	if (Number.parseInt(version, 10) < 9 && isRecord(root["packages"])) return root["packages"];
	return undefined;
};

export const parsePnpmLockfile = (
	path: string,
	content: string,
	importer: string | undefined,
): LockedTree<NpmEdgeMetadata> => {
	const root = projectDocument(path, parseDocuments(path, content));
	if (!isRecord(root)) {
		throw new LockfileError(path, "top level is not a mapping");
	}

	const version = String(root["lockfileVersion"] ?? "?");
	const builder = new TreeBuilder();

	const snapshots = snapshotTable(root, version);
	const pins = snapshots ?? (isRecord(root["packages"]) ? root["packages"] : {});

	const graph = new Map<string, ReadonlyArray<LockedEdge<NpmEdgeMetadata>>>();
	for (const [key, raw] of Object.entries(pins)) {
		const parsed = parsePnpmKey(key);
		if (parsed === null) {
			const described = describeKey(key);
			if (described !== null) builder.skip(described.name, described.spec, described.reason);
			continue;
		}
		// Keep the version, but let the walk report a gap only if a required edge reaches it.
		if (snapshots === undefined || !isRecord(raw)) {
			builder.add({ ...parsed, dependencies: [] });
			continue;
		}
		const dependencies = edgesOf(builder, parsed, raw);
		graph.set(snapshotKey(parsed, key), dependencies);
		builder.add({ ...parsed, dependencies });
	}

	collectRoots(builder, root, path, importer);

	return {
		...builder.finish({
			format: LockfileFormat.Pnpm,
			lockfileVersion: version,
			path,
			importer,
		}),
		snapshots: graph,
	};
};

const parseDocuments = (path: string, content: string): ReadonlyArray<unknown> => {
	try {
		return parseAllDocuments(content).map((document) => {
			const [error] = document.errors;
			if (error !== undefined) throw error;
			return document.toJS();
		});
	} catch (error) {
		throw new LockfileError(path, `not valid YAML — ${describeError(error)}`, { cause: error });
	}
};

/**
 * pnpm can write two documents: its own version and `configDependencies`, then the project. Both
 * have a `.` importer, so reading the first as the project would bundle pnpm itself.
 */
const projectDocument = (path: string, documents: ReadonlyArray<unknown>): unknown => {
	const [first, second] = documents;
	// Skipping a document that also lists project dependencies would drop them.
	const startsWithManager =
		importersList(first, MANAGER_FIELDS) && !importersList(first, PROJECT_FIELDS);

	if (!startsWithManager) {
		if (documents.length <= 1) return first;
	} else if (documents.length <= 2) {
		if (second === undefined || second === null) {
			throw new LockfileError(
				path,
				"it pins only pnpm's own dependencies, not the project's.\n" +
					"  Run `pnpm install` to add them.",
			);
		}
		if (!importersList(second, MANAGER_FIELDS)) return second;
	}

	throw new LockfileError(
		path,
		`it holds ${documents.length} YAML documents, and which one pins the project is unclear.\n` +
			"  pnpm writes its own dependencies first, then one document for the project.\n" +
			"  Regenerate the file with `pnpm install`.",
	);
};

/** Whether any importer has one of these fields, so a workspace member counts as much as the root. */
const importersList = (document: unknown, fields: ReadonlyArray<string>): boolean => {
	const importers = isRecord(document) ? document["importers"] : undefined;
	if (!isRecord(importers)) return false;
	return Object.values(importers).some(
		(importer) => isRecord(importer) && fields.some((field) => Object.hasOwn(importer, field)),
	);
};

const edgesOf = (
	builder: TreeBuilder,
	from: PnpmReference,
	snapshot: Record<string, unknown>,
): ReadonlyArray<LockedEdge<NpmEdgeMetadata>> => {
	const edges: Array<LockedEdge<NpmEdgeMetadata>> = [];

	const add = (field: string, kind: EdgeKind): void => {
		const entries = snapshot[field];
		if (!isRecord(entries)) return;
		for (const [name, raw] of Object.entries(entries)) {
			if (typeof raw !== "string") continue;
			const target = parsePnpmReference(name, raw);
			if (target === null) {
				if (kind === EdgeKind.Prod) builder.dangling(`${from.name}@${from.version}`, name);
				continue;
			}
			edges.push({
				...lockedEdge(target.name, target.version, kind),
				snapshot: snapshotKey(target, raw),
			});
		}
	};

	// v6 records resolved peers in dependencies. peerDependencies only declares ranges.
	add(fieldByRootKind[LockedRootKind.Prod], EdgeKind.Prod);
	add(fieldByRootKind[LockedRootKind.Optional], EdgeKind.Optional);

	return edges;
};

const collectRoots = (
	builder: TreeBuilder,
	root: Record<string, unknown>,
	path: string,
	member: string | undefined,
): void => {
	// A single-project lockfile has no `importers` block: its dependencies sit at the top level.
	const importers = isRecord(root["importers"]) ? root["importers"] : { ".": root };

	const selected =
		member === undefined
			? Object.values(importers)
			: Object.hasOwn(importers, member)
				? [importers[member]]
				: notCovered(path, member, Object.keys(importers));

	const seen = new Set<string>();
	for (const importer of selected) {
		if (!isRecord(importer)) continue;
		for (const kind of ROOT_KINDS) {
			const entries = importer[fieldByRootKind[kind]];
			if (!isRecord(entries)) continue;

			for (const [name, raw] of Object.entries(entries)) {
				const pin = importerRoot(name, raw, kind);
				if (pin === null) continue;
				const key = `${kind}|${pin.snapshot}`;
				if (seen.has(key)) continue;
				seen.add(key);
				builder.roots.push(pin);
			}
		}
	}
};

const importerRoot = (name: string, raw: unknown, kind: LockedRootKind) => {
	// v5 wrote a bare version string. v6 and v9 write `{specifier, version}`.
	const value = isRecord(raw) ? raw["version"] : raw;
	if (typeof value !== "string") return null;
	const target = parsePnpmReference(name, value);
	if (target === null) return null;
	const specifier =
		isRecord(raw) && typeof raw["specifier"] === "string" ? raw["specifier"] : undefined;
	return {
		...lockedRoot(target.name, target.version, kind, specifier),
		snapshot: snapshotKey(target, value),
	};
};

/**
 * The value is a bare version (`1.4.0`), or a full package key (`/lodash@4.17.21`) when the install
 * name is an alias. Both may carry a peer-resolution suffix in parentheses.
 */
const parsePnpmReference = (name: string, raw: string): PnpmReference | null => {
	const value = stripSuffix(raw);

	const exact = semver.valid(value, { loose: true });
	if (exact !== null) return { name, version: exact };

	return parsePnpmKey(raw);
};

/**
 * Splits a package key into name and version.
 *
 * Three encodings across the versions still in the wild:
 *   v5  `/@babel/core/7.0.0`
 *   v6  `/@babel/core@7.0.0`
 *   v9  `@babel/core@7.0.0`
 *
 * plus an optional `(peer@1.0.0)` or `(patch_hash=…)` suffix on any of them.
 */
export const parsePnpmKey = (key: string): PnpmReference | null => {
	const body = stripSuffix(key.startsWith("/") ? key.slice(1) : key);

	// A scoped name's own `@` sits at index 0, so only a later one separates the version. Without
	// one, this is the v5 form, split at the last `/`.
	const at = body.lastIndexOf("@");
	const cut = at > 0 ? at : body.lastIndexOf("/");
	if (cut <= 0) return null;

	const name = body.slice(0, cut);
	const version = semver.valid(body.slice(cut + 1), { loose: true });
	if (version === null || name.length === 0) return null;

	return { name, version };
};

const describeKey = (
	key: string,
): { readonly name: string; readonly spec: string; readonly reason: string } | null => {
	const body = key.startsWith("/") ? key.slice(1) : key;
	const at = body.lastIndexOf("@");
	if (at <= 0) return null;
	const name = body.slice(0, at);
	const spec = body.slice(at + 1);
	const target = parseDependencyTarget(name, spec);
	return {
		name,
		spec,
		reason: target._tag === "Unsupported" ? target.reason : "not an exact version",
	};
};

// Aliases and older lockfiles spell the package prefix differently on an edge.
const snapshotKey = (pin: PnpmReference, raw: string) =>
	lockedKey(pin.name, pin.version) + raw.slice(stripSuffix(raw).length);

const stripSuffix = (value: string): string => {
	const open = value.indexOf("(");
	return open === -1 ? value : value.slice(0, open);
};
