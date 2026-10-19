import semver from "semver";

import type { LockedEdge, LockedPackage, LockedRoot, LockedTree } from "@packall/core";
import { lockedKey, LockfileError } from "@packall/core";
import { parseDependencyTarget } from "../dependency-range.js";
import type { EdgeKind, NpmEdgeMetadata } from "../enums/edge-kind.js";
import { LockedRootKind } from "../enums/edge-kind.js";
import type { LockfileFormat } from "../enums/lockfile-format.js";

/**
 * Which manifest block each root kind is declared in.
 *
 * The block names are the same across npm, pnpm and bun; only which of them a
 * given format writes differs, which is why each parser supplies its own order
 * rather than iterating this.
 */
export const fieldByRootKind = {
	[LockedRootKind.Prod]: "dependencies",
	[LockedRootKind.Optional]: "optionalDependencies",
	[LockedRootKind.Dev]: "devDependencies",
	[LockedRootKind.Peer]: "peerDependencies",
} as const satisfies Record<LockedRootKind, string>;

/** The edge of one kind that pins `name` to `version`. */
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

/** The root of one kind that pins `name` to `version`, which `specifier` asked for. */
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
	/** Names dropped on purpose, so an edge into one is explained, not alarming. */
	private readonly skipped = new Set<string>();
	private readonly seenWarnings = new Set<string>();

	add(pkg: LockedPackage<NpmEdgeMetadata>): void {
		const key = lockedKey(pkg.name, pkg.version);
		const existing = this.packages.get(key);
		if (existing === undefined) {
			this.packages.set(key, pkg);
			return;
		}
		// The same package at the same version can appear at several paths in a
		// nested layout. They are the same bytes; merge the edge sets so a copy
		// recorded with fewer dependencies does not lose any.
		this.packages.set(key, {
			...existing,
			dependencies: mergeEdges(existing.dependencies, pkg.dependencies),
		});
	}

	addRoot(root: LockedRoot<NpmEdgeMetadata>): void {
		if (this.roots.some((existing) => existing.name === root.name)) return;
		this.roots.push(root);
	}

	warn(message: string): void {
		if (this.seenWarnings.has(message)) return;
		this.seenWarnings.add(message);
		this.warnings.push(message);
	}

	/** Notes an entry that is real but cannot come from a registry. */
	skip(name: string, spec: string, reason: string): void {
		this.skipped.add(name);
		this.warn(`skipped ${name}@${spec} (${reason}) — not fetchable from a registry`);
	}

	/**
	 * Records a required edge that resolved to nothing.
	 *
	 * An edge into something skipped on purpose is expected — you cannot bundle a
	 * `workspace:` sibling from a registry — so it stays a warning. Anything else
	 * means the file does not pin what it claims to.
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
 * Reads the right-hand side of a locked entry as an exact version.
 *
 * Returns the version when it is one, or the reason it is not — `file:../x`,
 * `workspace:*`, a git URL. `parseDependencyTarget` already classifies every
 * one of those for package.json parsing, so the vocabulary of skip reasons
 * stays identical between the two paths.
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
 * Raised when a lockfile found by walking up turns out not to cover the
 * package.json that went looking for it.
 *
 * Worth distinguishing from "no lockfile at all": the file exists and is
 * readable, it simply belongs to a different project, and bundling it would
 * produce someone else's dependency set.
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
