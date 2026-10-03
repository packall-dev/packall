import type * as Option from "effect/Option";

import type { Layout } from "@packall/core";
import type { Ecosystem } from "./enums/ecosystem.js";

/** A command name the package installs, and the ecosystem that command is fixed to. */
export type Program = {
	/** The name as it is typed, and as every printed command repeats it. */
	readonly name: string;
	/** Absent for `packall`, which bundles from every ecosystem. */
	readonly ecosystem?: Ecosystem | undefined;
};

/**
 * The shape the handler receives.
 *
 * Written out rather than inferred so that the helpers below have a stable,
 * readable contract instead of a conditional type nobody can hover.
 */
export type Config = {
	/** The command this run was started as. Absent means `packall`. */
	readonly program?: Program | undefined;
	/** Positional specs, followed by every `--spec`. */
	readonly specs: ReadonlyArray<string>;
	/** `--ecosystem`, or a fixed command's own. Absent means npm. */
	readonly ecosystem: Option.Option<Ecosystem>;
	/** Every `--spec-file`, in the order given. */
	readonly specFile: ReadonlyArray<string>;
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

/**
 * Narrows the parsed arguments into `Config`, and makes `--spec` one more
 * positional spec.
 *
 * `Argument.variadic` widens its element type to `unknown`, so the positional
 * specs are narrowed here rather than asserted: `Argument.string` only ever
 * produces strings, and a guard that is a no-op at runtime is still cheaper
 * than a cast that stops the compiler checking the other thirty fields.
 */
export const toConfig = (
	parsed: Omit<Config, "specs" | "program"> & {
		readonly specs: ReadonlyArray<unknown>;
		readonly spec: ReadonlyArray<string>;
	},
	program: Program,
): Config => {
	const { spec, specs, ...rest } = parsed;

	return {
		...rest,
		program,
		specs: [...specs.flatMap((item) => (typeof item === "string" ? item : [])), ...spec],
	};
};
