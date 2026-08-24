import type { ValueOf } from "../types/value-of.js";

/** How the resulting tarball(s) are shaped. */
export const Layout = {
	/**
	 * One tarball per requested spec, each carrying its own complete dependency
	 * closure. Shared dependencies repeat across tarballs, so the total is
	 * larger — but each one imports, rolls back and hands off independently.
	 */
	PerSpec: "per-spec",
	/**
	 * One tarball for everything, with the union of all closures deduplicated.
	 * Smallest output and a single import step; all-or-nothing to roll back.
	 */
	Single: "single",
	/**
	 * No archive at all — just the npm-layout directory tree, ready for
	 * `jf rt upload` or rsync.
	 */
	Dir: "dir",
	/**
	 * Every tarball side by side in one directory — no archive, and no
	 * `name/-/` nesting. For tooling that globs `*.tgz` out of one directory
	 * rather than walking a registry tree.
	 */
	Flat: "flat",
} as const;

export type Layout = ValueOf<typeof Layout>;

export const Layouts: ReadonlyArray<Layout> = Object.values(Layout);
