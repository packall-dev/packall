import semver from "semver";

import type { LockedEdge, LockedPackage, LockedRoot, LockedTree } from "@packall/core";
import { lockedKey, LockfileError } from "@packall/core";
import { parseDependencyTarget } from "../dependency-range.js";
import type { EdgeKind, NpmEdgeMetadata } from "../enums/edge-kind.js";
import { LockedRootKind } from "../enums/edge-kind.js";
import type { LockfileFormat } from "../enums/lockfile-format.js";

/**
 * Which manifest block each root kind is declared in. Each parser supplies its own order, because
 * formats write different blocks.
 */
export const fieldByRootKind = {
	[LockedRootKind.Prod]: "dependencies",
	[LockedRootKind.Optional]: "optionalDependencies",
	[LockedRootKind.Dev]: "devDependencies",
	[LockedRootKind.Peer]: "peerDependencies",
} as const satisfies Record<LockedRootKind, string>;

export const lockedEdge = (
	name: string,
	version: string,
	kind: EdgeKind,
): LockedEdge<NpmEdgeMetadata> => ({
	name,
	version,
	requirement: version,
	optional: kind === LockedRootKind.Optional,
	label: kind,
	metadata: { kind },
});

export const lockedRoot = (
	name: string,
	version: string,
	kind: LockedRootKind,
	specifier?: string,
): LockedRoot<NpmEdgeMetadata> => ({
	name,
	version,
	requirement: version,
	optional: kind === LockedRootKind.Optional,
	label: kind,
	metadata: { kind },
	specifier,
});

export class TreeBuilder {
	readonly packages = new Map<string, LockedPackage<NpmEdgeMetadata>>();
	readonly roots: Array<LockedRoot<NpmEdgeMetadata>> = [];
	readonly warnings: Array<string> = [];
	readonly incomplete: Array<string> = [];
	/** Names dropped on purpose, so an edge into one stays a warning. */
	private readonly skipped = new Set<string>();
	private readonly rootIndex = new Map<string, number>();
	private readonly seenWarnings = new Set<string>();

	add(pkg: LockedPackage<NpmEdgeMetadata>): void {
		const key = lockedKey(pkg.name, pkg.version);
		const existing = this.packages.get(key);
		if (existing === undefined) {
			this.packages.set(key, pkg);
			return;
		}
		// A nested layout can hold the same package and version at several paths. Merging the edge
		// sets keeps a copy recorded with fewer dependencies from losing any.
		this.packages.set(key, {
			...existing,
			dependencies: mergeEdges(existing.dependencies, pkg.dependencies),
		});
	}

	addRoot(root: LockedRoot<NpmEdgeMetadata>): void {
		const key = lockedKey(root.name, root.version);
		const index = this.rootIndex.get(key);
		if (index === undefined) {
			this.rootIndex.set(key, this.roots.length);
			this.roots.push(root);
		} else if (
			root.metadata.kind === LockedRootKind.Prod &&
			this.roots[index]?.metadata.kind !== LockedRootKind.Prod
		) {
			// A different member's filterable declaration cannot hide a required version.
			this.roots[index] = root;
		}
	}

	warn(message: string): void {
		if (this.seenWarnings.has(message)) return;
		this.seenWarnings.add(message);
		this.warnings.push(message);
	}

	skip(name: string, spec: string, reason: string): void {
		this.skipped.add(name);
		this.warn(`skipped ${name}@${spec} (${reason}) — not fetchable from a registry`);
	}

	/**
	 * An edge into something skipped on purpose, such as a `workspace:` sibling, stays a warning.
	 * Any other edge that resolves to nothing means the file does not pin what it claims to.
	 */
	dangling(from: string, name: string): void {
		if (this.skipped.has(name)) {
			this.warn(`${from} requires ${name}, which is not fetchable from a registry`);
			return;
		}
		this.incomplete.push(`${name} (required by ${from})`);
	}

	finish(input: {
		readonly format: LockfileFormat;
		readonly lockfileVersion: string;
		readonly path: string;
		readonly importer?: string | undefined;
	}): LockedTree<NpmEdgeMetadata> {
		if (this.packages.size === 0) {
			throw new LockfileError(input.path, "lockfile pins no packages that can be bundled");
		}
		return {
			format: input.format,
			lockfileVersion: input.lockfileVersion,
			path: input.path,
			importer: input.importer,
			packages: this.packages,
			roots: this.roots,
			warnings: this.warnings,
			incomplete: this.incomplete,
		};
	}
}

const mergeEdges = (
	a: ReadonlyArray<LockedEdge<NpmEdgeMetadata>>,
	b: ReadonlyArray<LockedEdge<NpmEdgeMetadata>>,
): ReadonlyArray<LockedEdge<NpmEdgeMetadata>> => {
	const merged = new Map<string, LockedEdge<NpmEdgeMetadata>>();
	for (const edge of [...a, ...b]) {
		merged.set(`${edge.name}@${edge.version}|${edge.metadata.kind}`, edge);
	}
	return [...merged.values()];
};

/**
 * Returns the version of a locked entry when it is exact, or the reason it is not: `file:../x`,
 * `workspace:*`, a git URL. `parseDependencyTarget` classifies them, so the skip reasons match
 * those of a package.json.
 */
export const asExactVersion = (
	name: string,
	raw: string,
):
	| { readonly _tag: "Version"; readonly version: string }
	| { readonly _tag: "Unsupported"; readonly reason: string } => {
	const exact = semver.valid(raw, { loose: true });
	if (exact !== null) return { _tag: "Version", version: exact };

	const target = parseDependencyTarget(name, raw);
	if (target._tag === "Unsupported") return { _tag: "Unsupported", reason: target.reason };
	return { _tag: "Unsupported", reason: "not an exact version" };
};

/**
 * Raised when a lockfile found by walking up does not cover the package.json that went looking for
 * it. The file is readable but belongs to a different project.
 */
export const notCovered = (path: string, importer: string, known: ReadonlyArray<string>): never => {
	const listed = known
		.slice(0, 8)
		.map((entry) => `    ${entry}`)
		.join("\n");
	throw new LockfileError(
		path,
		`it does not cover ${importer}.\n` +
			(known.length === 0
				? "  It records no workspace members."
				: `  Workspace members it does record:\n${listed}` +
					(known.length > 8 ? `\n    … and ${known.length - 8} more` : "")),
	);
};

/** `""` is how npm and bun spell the project at the lockfile's own level. */
export const importerKey = (importer: string): string => (importer === "." ? "" : importer);
