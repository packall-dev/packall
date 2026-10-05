import type { Edge } from "../registry.js";

/**
 * One edge out of a locked package, already pinned to an exact version.
 *
 * It is an `Edge` whose `requirement` is the version it pins, so its ecosystem
 * judges it as it judges an edge a registry declared.
 */
export type LockedEdge<Metadata = unknown> = Edge<Metadata> & {
	readonly version: string;
};

/** One package pinned by a lockfile. */
export type LockedPackage = {
	readonly name: string;
	readonly version: string;
	readonly dependencies: ReadonlyArray<LockedEdge>;
};

/** A direct dependency of the locked project: the edge from the project to it. */
export type LockedRoot<Metadata = unknown> = LockedEdge<Metadata> & {
	/** Whether the project needs it only for development. `includeDev` decides those. */
	readonly dev: boolean;
	/** The range the manifest asked for, kept for reporting. */
	readonly specifier?: string | undefined;
};

/** A whole lockfile, flattened. */
export type LockedTree = {
	/** The tool that wrote the file, as its ecosystem names it: `npm`, `pnpm`. */
	readonly format: string;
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
