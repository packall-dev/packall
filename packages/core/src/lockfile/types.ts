/**
 * The one output shape every lockfile parser produces.
 *
 * npm, pnpm and bun encode "package X at path P depends on Y" in three
 * different ways; once flattened into this graph, nothing downstream has to
 * know which manager wrote the file.
 */
import type { EdgeKind, LockedRootKind } from "../enums/edge-kind.js";
import type { LockfileFormat } from "../enums/lockfile-format.js";

/** One edge out of a locked package, already pinned to an exact version. */
export type LockedEdge = {
	readonly name: string;
	readonly version: string;
	readonly kind: EdgeKind;
};

/** One package pinned by a lockfile. */
export type LockedPackage = {
	readonly name: string;
	readonly version: string;
	readonly dependencies: ReadonlyArray<LockedEdge>;
};

/** A direct dependency of the locked project. */
export type LockedRoot = {
	readonly name: string;
	readonly version: string;
	readonly kind: LockedRootKind;
	/** The range the manifest asked for, kept for reporting. */
	readonly specifier?: string | undefined;
};

/** Options for reading a lockfile. */
export type LockfileParseOptions = {
	/**
	 * Which workspace member's dependencies become the roots, as a path relative
	 * to the lockfile in POSIX form — `"packages/core"`, or `"."` for the project
	 * at the lockfile's own level.
	 *
	 * Left undefined, every workspace member in the file contributes, which is
	 * what pointing `--file` straight at a lockfile should mean. It matters when
	 * a package.json found a lockfile by walking *up*: the file then pins the
	 * whole repository, and only one member of it was asked for.
	 */
	readonly importer?: string | undefined;
};

/** A whole lockfile, flattened. */
export type LockedTree = {
	readonly format: LockfileFormat;
	/** As the file declares it: `3`, `'9.0'`, `1`. */
	readonly lockfileVersion: string;
	/** Where it was read from, for error messages. */
	readonly path: string;
	/** The workspace member the roots came from, when one was selected. */
	readonly importer?: string | undefined;
	/** Every pinned package, keyed by `name@version`. */
	readonly packages: ReadonlyMap<string, LockedPackage>;
	/** The project's direct dependencies. */
	readonly roots: ReadonlyArray<LockedRoot>;
	/** Entries that were recognised but cannot be fetched from a registry. */
	readonly warnings: ReadonlyArray<string>;
	/**
	 * Required edges pointing at nothing the file pins.
	 *
	 * Distinct from `warnings`: a `workspace:` dependency that cannot be bundled
	 * is expected and gets a warning, while an ordinary registry dependency with
	 * no entry means the lockfile is genuinely partial and the bundle it produces
	 * would be missing a package. The caller decides what to do about it, but the
	 * two must not be confused.
	 */
	readonly incomplete: ReadonlyArray<string>;
};
