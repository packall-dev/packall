import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { Layout } from "./enums/layout.js";

/** Options governing version selection and the dependency walk. */
export type ResolveOptions = {
	/**
	 * The ecosystems the run's specs were parsed with. A resolved package belongs
	 * to its spec's ecosystem, and prints with a prefix exactly when that is not
	 * the default. Each ecosystem carries its own options: which edges it
	 * follows, and which platforms it keeps.
	 */
	readonly ecosystems: Ecosystems;
	/**
	 * When a root spec is a range, take *every* published version that satisfies
	 * it rather than only the best match.
	 *
	 * `npmb react@^18` bundles one version; `npmb --all-versions react@^18`
	 * bundles all of them.
	 */
	readonly allVersions: boolean;
	/**
	 * With `allVersions`, keep at most this many (newest first), in each
	 * environment the root's ecosystem resolves for.
	 */
	readonly maxVersions?: number | undefined;
	/** Let prereleases satisfy ranges that would not normally admit them. */
	readonly includePrerelease: boolean;
	/** How many registry requests to have in flight at once. */
	readonly concurrency: number;
	/**
	 * Ask a package's next registry when one answers that it does not know
	 * the package. Off, only the first registry is asked.
	 *
	 * No other failure moves on: a registry that rejects the request or cannot
	 * be reached stops the run.
	 */
	readonly registryFallback: boolean;
};

export const defaultResolveOptions: Omit<ResolveOptions, "ecosystems"> = {
	allVersions: false,
	includePrerelease: false,
	concurrency: 10,
	registryFallback: false,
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
	/**
	 * The most megabytes (10⁶ bytes) of platform-specific files the bundle may
	 * hold, as `--platform-threshold` takes it. Given, `plan` fails with
	 * `PlatformThresholdError` when the files come to more even at the least
	 * they can be, and `0` sets no limit and measures nothing. Absent, the
	 * resolution is measured against `DEFAULT_PLATFORM_THRESHOLD` and nothing
	 * fails. Either way, the resolution's `platformFiles` says what was measured.
	 */
	readonly platformThreshold?: number | undefined;
	/** Overwrite existing files in `outDir` instead of refusing. */
	readonly force: boolean;
	/**
	 * Planned output files to leave untouched, by file name.
	 *
	 * For `dir` and `flat`, keeping `bundle-manifest.json` skips the whole
	 * bundle before downloads or writes. Keeping only `IMPORT.md` leaves the
	 * guide untouched and writes the rest. For `single` and `per-spec`, each
	 * listed archive is skipped independently.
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
