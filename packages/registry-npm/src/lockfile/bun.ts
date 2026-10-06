import type { LockedEdge, LockedTree } from "@packall/core";
import { isRecord } from "@packall/core";
import type { NpmEdgeMetadata } from "../enums/edge-kind.js";
import { EdgeKind, LockedRootKind } from "../enums/edge-kind.js";
import { LockfileFormat } from "../enums/lockfile-format.js";
import { optionalPeerNames, parseJsonObject, stringRecord } from "./json.js";
import {
	asExactVersion,
	fieldByRootKind,
	importerKey,
	lockedEdge,
	lockedRoot,
	notCovered,
	TreeBuilder,
} from "./tree-builder.js";

/** One narrowed `packages` entry, keyed by its install path. */
type BunEntry = {
	readonly key: string;
	readonly name: string;
	readonly version: string;
	readonly dependencies: Readonly<Record<string, string>>;
	readonly optionalDependencies: Readonly<Record<string, string>>;
	readonly peerDependencies: Readonly<Record<string, string>>;
	readonly optionalPeers: ReadonlySet<string>;
};

/** Root blocks in bun's precedence order — the first mention of a name wins. */
const ROOT_KINDS = [
	LockedRootKind.Prod,
	LockedRootKind.Optional,
	LockedRootKind.Dev,
	LockedRootKind.Peer,
] as const;

export const parseBunLockfile = (
	path: string,
	content: string,
	importer: string | undefined,
): LockedTree<NpmEdgeMetadata> => {
	const root = parseJsonObject(path, content);
	const version = String(root["lockfileVersion"] ?? "?");
	const builder = new TreeBuilder();

	const packages = root["packages"];
	const entries = isRecord(packages)
		? collectEntries(builder, packages)
		: new Map<string, BunEntry>();

	const keys = new Set(entries.keys());
	for (const entry of entries.values()) {
		builder.add({
			name: entry.name,
			version: entry.version,
			dependencies: edgesOf(builder, entries, keys, entry),
		});
	}

	collectRoots(builder, entries, keys, root["workspaces"], path, importer);

	return builder.finish({ format: LockfileFormat.Bun, lockfileVersion: version, path, importer });
};

/**
 * Narrows bun's tuple entries.
 *
 * The value is a positional array whose shape depends on where the package came
 * from. A registry package is `[id, registry, info, integrity]`; a workspace
 * member or a git dependency is shorter and its `id` carries the protocol.
 */
const collectEntries = (
	builder: TreeBuilder,
	packages: Record<string, unknown>,
): Map<string, BunEntry> => {
	const entries = new Map<string, BunEntry>();

	for (const [key, raw] of Object.entries(packages)) {
		if (!Array.isArray(raw)) continue;

		const [id, , info] = raw;
		if (typeof id !== "string") continue;

		const at = id.lastIndexOf("@");
		if (at <= 0) continue;
		const name = id.slice(0, at);
		const spec = id.slice(at + 1);

		const version = asExactVersion(name, spec);
		if (version._tag === "Unsupported") {
			builder.skip(name, spec, version.reason);
			continue;
		}

		const details = isRecord(info) ? info : {};

		entries.set(key, {
			key,
			name,
			version: version.version,
			dependencies: stringRecord(details["dependencies"]),
			optionalDependencies: stringRecord(details["optionalDependencies"]),
			peerDependencies: stringRecord(details["peerDependencies"]),
			optionalPeers: collectOptionalPeers(details),
		});
	}

	return entries;
};

/** bun lists optional peers as a name array rather than npm's metadata object. */
const collectOptionalPeers = (details: Record<string, unknown>): ReadonlySet<string> => {
	const listed = details["optionalPeers"];
	const names = Array.isArray(listed)
		? listed.flatMap((entry) => (typeof entry === "string" ? entry : []))
		: [];
	return new Set([...names, ...optionalPeerNames(details["peerDependenciesMeta"])]);
};

const edgesOf = (
	builder: TreeBuilder,
	entries: ReadonlyMap<string, BunEntry>,
	keys: ReadonlySet<string>,
	entry: BunEntry,
): ReadonlyArray<LockedEdge<NpmEdgeMetadata>> => {
	const edges: Array<LockedEdge<NpmEdgeMetadata>> = [];

	const add = (names: ReadonlyArray<string>, kind: EdgeKind): void => {
		for (const name of names) {
			const target = findEntry(entries, keys, entry.key, name);
			if (target === undefined) {
				if (kind === EdgeKind.Prod)
					builder.dangling(`${entry.name}@${entry.version}`, name);
				continue;
			}
			edges.push(lockedEdge(target.name, target.version, kind));
		}
	};

	add(Object.keys(entry.dependencies), EdgeKind.Prod);
	add(Object.keys(entry.optionalDependencies), EdgeKind.Optional);
	add(
		Object.keys(entry.peerDependencies).filter((name) => !entry.optionalPeers.has(name)),
		EdgeKind.Peer,
	);

	return edges;
};

const collectRoots = (
	builder: TreeBuilder,
	entries: ReadonlyMap<string, BunEntry>,
	keys: ReadonlySet<string>,
	workspaces: unknown,
	path: string,
	member: string | undefined,
): void => {
	if (!isRecord(workspaces)) return;

	const selected =
		member === undefined
			? Object.values(workspaces)
			: Object.hasOwn(workspaces, importerKey(member))
				? [workspaces[importerKey(member)]]
				: notCovered(path, member, workspacePaths(workspaces));

	for (const workspace of selected) {
		if (!isRecord(workspace)) continue;
		for (const kind of ROOT_KINDS) {
			const declared = stringRecord(workspace[fieldByRootKind[kind]]);
			for (const [name, specifier] of Object.entries(declared)) {
				const target = findEntry(entries, keys, "", name);
				if (target === undefined) continue;
				builder.addRoot(lockedRoot(target.name, target.version, kind, specifier));
			}
		}
	}
};

const workspacePaths = (workspaces: Record<string, unknown>): ReadonlyArray<string> =>
	Object.keys(workspaces).map((key) => (key === "" ? "." : key));

/**
 * bun nests with a plain `/`, and package names contain `/` too, so a parent
 * key cannot be found by string-splitting alone — `@babel/core` would split
 * into a scope that is not a key. `parentKey` only accepts a prefix that is
 * itself an entry, which resolves the ambiguity.
 */
const findEntry = (
	entries: ReadonlyMap<string, BunEntry>,
	keys: ReadonlySet<string>,
	fromKey: string,
	name: string,
): BunEntry | undefined => {
	let scope = fromKey;
	for (;;) {
		const found = entries.get(scope === "" ? name : `${scope}/${name}`);
		if (found !== undefined) return found;
		if (scope === "") return undefined;
		scope = parentKey(keys, scope);
	}
};

const parentKey = (keys: ReadonlySet<string>, key: string): string => {
	for (let at = key.lastIndexOf("/"); at > 0; at = key.lastIndexOf("/", at - 1)) {
		const prefix = key.slice(0, at);
		if (keys.has(prefix)) return prefix;
	}
	return "";
};
