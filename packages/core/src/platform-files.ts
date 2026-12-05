import { formatBytes } from "./utils/format-bytes.js";

/** The size threshold, in megabytes, that a run naming none is measured against. */
export const DEFAULT_PLATFORM_THRESHOLD = 250;

/** One megabyte, as the size threshold counts it. */
export const MEGABYTE = 1_000_000;

/** What a bundle's platform-specific files would come to, narrowed to one platform. */
export type PlatformBytes = {
	/** The platform, as `--platform` spells it: `linux-x64`. */
	readonly platform: string;
	/**
	 * The bytes of the files built for it, and of those that stay whatever
	 * platforms the bundle is narrowed to. A file several platforms share
	 * counts under each, so the platforms' bytes do not add up to the total.
	 */
	readonly bytes: number;
	/** Whether every file counted has a known size. */
	readonly exact: boolean;
	/** Whether every file counted has a size or an upper bound, so `bytes` is short of none. */
	readonly complete: boolean;
};

/**
 * The platform-specific files of a resolution, measured against the size
 * threshold: the files its ecosystems' `filePlatforms` name a platform for.
 */
export type PlatformFiles = {
	/** How many distinct files are platform-specific. */
	readonly files: number;
	/**
	 * What they come to, in bytes: a file's size where it is known, and its
	 * upper bound where only that is.
	 */
	readonly bytes: number;
	/** The part of `bytes` known exactly: the least the files can come to. */
	readonly exactBytes: number;
	/** Whether every file's size is known, so `bytes` is neither a bound nor short of a file. */
	readonly exact: boolean;
	/** Whether every file has a size or an upper bound, so `bytes` is short of none. */
	readonly complete: boolean;
	/** The ids of the ecosystems whose files were counted at an upper bound. */
	readonly bounded: ReadonlyArray<string>;
	/** How many files have neither a size nor a bound, and count as nothing. */
	readonly unknown: number;
	/** The ids of the ecosystems that have platform-specific files. */
	readonly ecosystems: ReadonlyArray<string>;
	/** The bundle narrowed to each platform a file names, by platform. */
	readonly platforms: ReadonlyArray<PlatformBytes>;
	/** The threshold measured against, in megabytes. */
	readonly threshold: number;
	/** Whether the run gave the threshold, which makes it a limit. */
	readonly thresholdGiven: boolean;
	/** Whether `bytes` is over the threshold. */
	readonly exceeded: boolean;
};

/**
 * A size as the run prints it: `833 MB` where every file's size is known,
 * `up to 833 MB` where some are upper bounds, and `833 MB (some sizes
 * unknown)` where some files have neither, so the total may be larger.
 */
export const formatSize = (
	bytes: number,
	known: { readonly exact: boolean; readonly complete: boolean },
): string => {
	if (known.exact) return formatBytes(bytes);
	return known.complete
		? `up to ${formatBytes(bytes)}`
		: `${formatBytes(bytes)} (some sizes unknown)`;
};
