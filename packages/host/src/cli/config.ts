import type * as Option from "effect/Option";

import type { Layout } from "@packall/core";

export type Program = {
	/** The name as it is typed, and as every printed command repeats it. */
	readonly name: string;
	/** The id of the one ecosystem a fixed command bundles from. Absent for a command that takes several. */
	readonly ecosystem?: string | undefined;
};

export type Config = {
	/** The command this run was started as. Absent means `packall`. */
	readonly program?: Program | undefined;
	/** Positional specs, followed by every `--spec`. */
	readonly specs: ReadonlyArray<string>;
	/** `--ecosystem`, or a fixed command's own. Absent means the command's default. */
	readonly ecosystem: Option.Option<string>;
	/**
	 * The values of the flags the command's ecosystems own, keyed as their
	 * descriptors are. Each plugin reads its own.
	 */
	readonly ecosystemFlags: Readonly<Record<string, unknown>>;
	readonly specFile: ReadonlyArray<string>;
	readonly file: Option.Option<string>;
	readonly prod: boolean;
	readonly lockfile: string;
	readonly out: string;
	readonly layout: Option.Option<Layout>;
	/** Absent asks at the default threshold. Present switches without asking. */
	readonly layoutThreshold: Option.Option<number>;
	readonly archiveName: Option.Option<string>;
	readonly allVersions: boolean;
	readonly maxVersions: Option.Option<number>;
	readonly includePrerelease: boolean;
	readonly platform: ReadonlyArray<string>;
	/** Absent asks, or warns, at the default threshold. Present is a limit `--yes` keeps. */
	readonly platformThreshold: Option.Option<number>;
	/** As typed. Absent on a command without the flag. */
	readonly experimental?: ReadonlyArray<string> | undefined;
	readonly experimentalStrict?: boolean | undefined;
	/** In the order given, ecosystem prefix included. */
	readonly registry: ReadonlyArray<string>;
	readonly registryFallback: boolean;
	readonly timeout: number;
	readonly retries: number;
	readonly concurrency: number;
	readonly dryRun: boolean;
	readonly verify: boolean;
	readonly force: Option.Option<boolean>;
	readonly forceSpec: ReadonlyArray<string>;
	readonly printAbsolutePath: boolean;
	readonly json: boolean;
	readonly quiet: boolean;
	readonly interactive: boolean;
	readonly nonInteractive?: boolean | undefined;
	readonly accessible?: boolean | undefined;
	readonly color?: boolean | undefined;
	readonly yes: boolean;
};
