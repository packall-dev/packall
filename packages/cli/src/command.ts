import * as Option from "effect/Option";
import { Command } from "effect/unstable/cli";

import type { Config, Program } from "./config.js";
import { PACKALL, VERSION } from "./constants.js";
import { Ecosystem } from "./enums/ecosystem.js";
import { flags, specsArgument } from "./flags.js";
import { run } from "./run.js";

/**
 * What the tool is for, in one line, at the top of `--help`.
 *
 * The same sentence as the README's opening, because both answer the same
 * question and two versions of it would drift.
 * "Complete dependency closure" is the load-bearing part: the thing that
 * distinguishes this from `npm pack` is that it follows the graph.
 */
const DESCRIPTION =
	"Bundle npm packages and their complete dependency closure into tarballs you can carry " +
	"across an air gap and import into a registry on a restricted network.";

const { ecosystem: _ecosystem, ...fixedFlags } = flags;

/**
 * Builds a bundling command that answers to `program.name`.
 *
 * With `program.ecosystem`, the command is fixed to that ecosystem: it has no
 * `--ecosystem` flag, and a spec whose prefix names another ecosystem fails
 * the run. Without it, the command takes `--ecosystem` and bundles from any
 * of them in one run.
 */
export const makeBundleCommand = (program: Program) => {
	const { ecosystem } = program;

	return ecosystem === undefined
		? Command.make(program.name, { specs: specsArgument, ...flags }, (parsed) =>
				run(toConfig(parsed, program)),
			).pipe(Command.withDescription(DESCRIPTION))
		: Command.make(program.name, { specs: specsArgument, ...fixedFlags }, (parsed) =>
				run(toConfig({ ...parsed, ecosystem: Option.some(ecosystem) }, program)),
			).pipe(Command.withDescription(DESCRIPTION));
};

/** A command `makeBundleCommand` builds. */
export type BundleCommand = ReturnType<typeof makeBundleCommand>;

/** The root command: `packall`, which bundles from every ecosystem. */
export const bundleCommand = makeBundleCommand({ name: PACKALL });

/** `npmb`: the same command, fixed to npm. */
export const npmbCommand = makeBundleCommand({ name: "npmb", ecosystem: Ecosystem.Npm });

/** Every command the package installs. */
export const bundleCommands: ReadonlyArray<BundleCommand> = [bundleCommand, npmbCommand];

/** The runnable CLI. */
export const cli = Command.run(bundleCommand, { version: VERSION });

/**
 * Narrows the parsed arguments into `Config`, and makes `--spec` one more
 * positional spec.
 *
 * `Argument.variadic` widens its element type to `unknown`, so the positional
 * specs are narrowed here rather than asserted: `Argument.string` only ever
 * produces strings, and a guard that is a no-op at runtime is still cheaper
 * than a cast that stops the compiler checking the other thirty fields.
 */
const toConfig = (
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
