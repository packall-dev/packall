import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { Layout } from "./enums/layout.js";
import type { PlatformFilter } from "./platform.js";
import { allPlatforms } from "./platform.js";

/** Which dependency edges the resolver follows. */
export type DependencyScope = {
	/**
	 * Follow `optionalDependencies`. On by default — this is where per-platform
	 * native binaries live, and omitting them is the most common reason an
	 * offline install fails on a machine other than the one that built it.
	 */
	readonly optional: boolean;
	/**
	 * Follow non-optional `peerDependencies`. On by default, because npm 7+
	 * auto-installs peers and will reach for the network if they are absent.
	 */
	readonly peer: boolean;
	/** Which platforms optional dependencies are kept for. */
	readonly platforms: PlatformFilter;
};

export const defaultScope: DependencyScope = {
	optional: true,
	peer: true,
	platforms: allPlatforms,
};

/** Options governing version selection and the dependency walk. */
export type ResolveOptions = {
	/**
	 * The ecosystems the run's specs were parsed with. A resolved package belongs
	 * to its spec's ecosystem, and prints with a prefix exactly when that is not
	 * the default.
	 */
	readonly ecosystems: Ecosystems;
	readonly scope: DependencyScope;
	/**
	 * When a root spec is a range, take *every* published version that satisfies
	 * it rather than only the best match.
	 *
	 * `npmb react@^18` bundles one version; `npmb --all-versions react@^18`
	 * bundles all of them.
	 */
	readonly allVersions: boolean;
	/** With `allVersions`, keep at most this many (newest first). */
	readonly maxVersions?: number | undefined;
	/** Let prereleases satisfy ranges that would not normally admit them. */
	readonly includePrerelease: boolean;
	/** How many registry requests to have in flight at once. */
	readonly concurrency: number;
};

export const defaultResolveOptions: Omit<ResolveOptions, "ecosystems"> = {
	scope: defaultScope,
	allVersions: false,
	includePrerelease: false,
	concurrency: 10,
};

/** Options for a full bundle run. */
export type BundleOptions = ResolveOptions & {
	readonly layout: Layout;
	/** Directory the finished artifacts are written to. */
	readonly outDir: string;
	/** Base name for the archive in `single` layout. Defaults to `bundle`. */
	readonly archiveName?: string | undefined;
	/** Resolve and report, but download nothing and write nothing. */
	readonly dryRun: boolean;
	/**
	 * Verify every tarball against the checksum the registry advertised.
	 *
	 * On by default and there is essentially no good reason to turn it off; the
	 * escape hatch exists only for registries that serve broken metadata.
	 */
	readonly verifyIntegrity: boolean;
	/** Overwrite existing files in `outDir` instead of refusing. */
	readonly force: boolean;
	/**
	 * Planned output files to leave untouched, by file name.
	 *
	 * The engine never asks anything; deciding is the caller's job. The CLI's
	 * `--force prompt` resolves its per-file answers into this set, so "keep the
	 * existing one" means that artifact is simply not produced, and the rest of
	 * the run continues.
	 */
	readonly skipExisting?: ReadonlySet<string> | undefined;
	/**
	 * Planned output files that may be replaced, by file name.
	 *
	 * A narrower `force`: `--force tsdown` says "replace tsdown's bundle, and
	 * still ask about anything else".
	 */
	readonly overwrite?: ReadonlySet<string> | undefined;
};

export const defaultBundleOptions: Omit<BundleOptions, "outDir" | "ecosystems"> = {
	...defaultResolveOptions,
	layout: Layout.PerSpec,
	dryRun: false,
	verifyIntegrity: true,
	force: false,
};
