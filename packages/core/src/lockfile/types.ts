import type { Edge } from "../registry.js";

/**
 * One edge out of a locked package, already pinned to an exact version.
 *
 * It is an `Edge` whose `requirement` is the version it pins, so its ecosystem
 * judges it as it judges an edge a registry declared.
 */
export type LockedEdge<Metadata = unknown> = Edge<Metadata> & {
	readonly version: string;
	/**
	 * Key in `LockedTree.snapshots` when the same version has distinct dependency graphs.
	 * @since next
	 */
	readonly snapshot?: string | undefined;
};

export type LockedPackage<Metadata = unknown> = {
	readonly name: string;
	readonly version: string;
	readonly dependencies: ReadonlyArray<LockedEdge<Metadata>>;
};

/** A direct dependency of the locked project: the edge from the project to it. */
export type LockedRoot<Metadata = unknown> = LockedEdge<Metadata> & {
	/** The range the manifest asked for, kept for reporting. */
	readonly specifier?: string | undefined;
};

/**
 * A project a lockfile pins from somewhere the registry does not serve. The
 * run reaches it where it reaches `from`, the key of the locked package the
 * edge leaves, or the roots when `from` is absent, and follows `edge`.
 */
export type UnbundledPin<Metadata = unknown> = {
	readonly from?: string | undefined;
	readonly edge: LockedEdge<Metadata>;
};

/** A whole lockfile, flattened. `Metadata` is what its ecosystem keeps on each edge. */
export type LockedTree<Metadata = unknown> = {
	/** The tool that wrote the file, as its ecosystem names it: `npm`, `pnpm`. */
	readonly format: string;
	/** As the file declares it: `3`, `'9.0'`, `1`. */
	readonly lockfileVersion: string;
	/** Where it was read from, for error messages. */
	readonly path: string;
	/** The workspace member the roots came from, when one was selected. */
	readonly importer?: string | undefined;
	/** Every pinned package, keyed by `name@version`. */
	readonly packages: ReadonlyMap<string, LockedPackage<Metadata>>;
	/**
	 * Outgoing edges by snapshot key. To narrow a snapshot's dependencies, filter its list
	 * here. Only edges without a snapshot follow `LockedPackage.dependencies`.
	 * @since next
	 */
	readonly snapshots?: ReadonlyMap<string, ReadonlyArray<LockedEdge<Metadata>>> | undefined;
	readonly roots: ReadonlyArray<LockedRoot<Metadata>>;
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
	/**
	 * How to bring the file up to date, as the sentence a
	 * `LockfileIncompleteError` prints. Absent, it says to run
	 * `<format> install`.
	 */
	readonly refresh?: string | undefined;
	/**
	 * The projects the roots reach that the registry does not serve, such as a
	 * workspace member or a project from git. They are not bundled, and a
	 * manifest that declares one the run reaches has not drifted from the file.
	 */
	readonly unbundled?: ReadonlyArray<UnbundledPin<Metadata>> | undefined;
};
