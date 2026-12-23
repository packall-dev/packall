import type { ValueOf } from "../types/value-of.js";

export const Layout = {
	/**
	 * One tarball for each package version the specs resolve to, carrying its complete dependency
	 * closure. Specs that resolve to the same version share a tarball. Shared dependencies repeat
	 * across tarballs, so the total is larger, but each one imports, rolls back and hands off
	 * independently.
	 */
	PerSpec: "per-spec",
	/**
	 * One tarball for everything, with the union of all closures deduplicated. The smallest output
	 * and a single import step, but all or nothing to roll back.
	 */
	Single: "single",
	/**
	 * No archive: the directory tree laid out the way a registry serves it, ready to upload or
	 * rsync.
	 */
	Dir: "dir",
	/**
	 * Every file side by side in one directory, for tooling that globs one directory rather than
	 * walking a registry tree.
	 */
	Flat: "flat",
} as const;

export type Layout = ValueOf<typeof Layout>;

export const Layouts: ReadonlyArray<Layout> = Object.values(Layout);
