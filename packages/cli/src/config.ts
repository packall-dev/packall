import type * as Option from "effect/Option";

import type { Layout } from "@packall/core";
import type { Ecosystem } from "./enums/ecosystem.js";

/**
 * The shape the handler receives.
 *
 * Written out rather than inferred so that the helpers below have a stable,
 * readable contract instead of a conditional type nobody can hover.
 */
export type Config = {
	/** Positional specs, followed by every `--spec`. */
	readonly specs: ReadonlyArray<string>;
	/** Absent means npm. */
	readonly ecosystem: Option.Option<Ecosystem>;
	readonly file: Option.Option<string>;
	readonly prod: boolean;
	readonly lockfile: string;
	readonly out: string;
	readonly layout: Option.Option<Layout>;
	/** Absent means "ask at the default"; present means "switch at this, silently". */
	readonly layoutThreshold: Option.Option<number>;
	readonly archiveName: Option.Option<string>;
	readonly allVersions: boolean;
	readonly maxVersions: Option.Option<number>;
	readonly includePrerelease: boolean;
	readonly optional: boolean;
	readonly peer: boolean;
	readonly platform: ReadonlyArray<string>;
	readonly registry: Option.Option<string>;
	readonly npmrc: Option.Option<string>;
	readonly rewriteTarballHost: boolean;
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
	readonly yes: boolean;
};
