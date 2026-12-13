import type { PlatformFilter } from "@packall/core";
import type * as Setting from "./setting.js";

/**
 * The options a host shares with every plugin in a run. A plugin may read
 * one, ignore it, or declare a setting of its own that it combines with one.
 */
export type HarnessOptions = {
	/** Whether the run leaves out development dependencies. */
	readonly prod: boolean;
	/** The platforms the run bundles for. */
	readonly platforms: PlatformFilter;
	/** How long a connection, preflight check or request may take to respond. */
	readonly requestTimeoutMs: number;
	/** How many times a transient failure is retried. */
	readonly retries: number;
	/** Whether a package's next registry is asked when one does not know the package. */
	readonly registryFallback: boolean;
};

/**
 * What a plugin receives for a run. `settings` holds only the settings the
 * plugin's registration declares, and neither object holds the other's
 * values.
 */
export type RunInputs<S extends Setting.Fields> = {
	readonly harness: HarnessOptions;
	readonly settings: Setting.Decoded<S>;
};
