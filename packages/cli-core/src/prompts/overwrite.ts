import type { Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import type { BundleContext, Ecosystems, PlannedOutput, Resolution } from "@packall/core";
import { MANIFEST_FILE, plannedOutputs, README_FILE, splitEcosystemPrefix } from "@packall/core";
import type { Config } from "../config.js";
import { ForceMode } from "../enums/force-mode.js";
import { OverwriteAnswer } from "../enums/overwrite-answer.js";
import { mayAsk } from "../modes.js";
import { select } from "./choice.js";

/** How `--force` was answered. */
export type ForcePolicy = {
	/** What to do about collisions not named in `specs`. */
	readonly global: ForceMode;
	/** Specs always replaced, whatever `global` says. */
	readonly specs: ReadonlyArray<string>;
};

/** What a run should do about output files that already exist. */
export type OverwritePlan = {
	/** True once the answer is "always", or `--force true`. */
	readonly force: boolean;
	/** Outputs the user chose to leave alone; these are never produced. */
	readonly skipExisting: ReadonlySet<string>;
	/** Outputs cleared for replacement without forcing the whole run. */
	readonly overwrite: ReadonlySet<string>;
};

/**
 * Separators are commas or whitespace, for the same PowerShell reason as
 * `--platform`.
 */
export const parseForce = (
	force: Option.Option<boolean>,
	spec: ReadonlyArray<string>,
): ForcePolicy => ({
	// Absent is `None`, not `false` — which is why the boolean is wrapped in
	// `Flag.optional`. Without it, omitting the flag would mean "refuse" rather
	// than "ask", turning the safe default into a hard failure on every run into
	// a directory that already holds something.
	global: Option.isSome(force)
		? force.value
			? ForceMode.All
			: ForceMode.None
		: ForceMode.Prompt,
	specs: spec.flatMap((value) => value.split(/[,\s]+/)).filter((value) => value.length > 0),
});

export const resolveOverwrites = (
	resolution: Resolution,
	options: BundleContext,
	config: Config,
	interactive: boolean,
) =>
	planOverwrites(
		resolution,
		options,
		parseForce(config.force, config.forceSpec),
		mayAsk(config, interactive),
	);

export const planOverwrites = (
	resolution: Resolution,
	options: BundleContext,
	policy: ForcePolicy,
	canPrompt: boolean,
): Effect.Effect<OverwritePlan, never, Command.Environment | FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const empty: ReadonlySet<string> = new Set();

		if (policy.global === ForceMode.All) {
			return { force: true, skipExisting: empty, overwrite: empty };
		}
		if (options.dryRun) return { force: false, skipExisting: empty, overwrite: empty };

		const fs = yield* FileSystem.FileSystem;
		const existing: Array<PlannedOutput> = [];
		for (const planned of plannedOutputs(resolution, options)) {
			const exists = yield* fs
				.exists(`${options.outDir}/${planned.file}`)
				.pipe(Effect.orElseSucceed(() => false));
			if (exists) existing.push(planned);
		}

		if (existing.length === 0) return { force: false, skipExisting: empty, overwrite: empty };

		// --force-spec is settled before anything is asked, so a named spec is
		// never prompted about — that is the point of naming it.
		const overwrite = new Set(
			existing.flatMap((planned) =>
				policy.specs.some((spec) => forcesOutput(spec, planned, options.ecosystems))
					? planned.file
					: [],
			),
		);
		const rest = existing.filter((planned) => !overwrite.has(planned.file));

		// --no-force governs everything not named: the engine reports those by
		// name and exits non-zero, while the named ones still get replaced.
		if (policy.global === ForceMode.None) {
			return { force: false, skipExisting: empty, overwrite };
		}

		// Nothing left to ask about, or nothing to ask with.
		if (rest.length === 0 || !canPrompt) {
			return { force: false, skipExisting: empty, overwrite };
		}

		return yield* askEach(
			rest.map((planned) => planned.file),
			options,
			overwrite,
		);
	});

/**
 * Does `spec` (a name, or a pin in its ecosystem's syntax, with or
 * without an ecosystem prefix) name this planned output? A spec with no prefix
 * names an output of the run's default ecosystem only.
 */
export const forcesOutput = (
	spec: string,
	planned: PlannedOutput,
	ecosystems: Ecosystems,
): boolean => {
	if (planned.name === undefined) return false;
	const { ecosystem = ecosystems.default, text } = splitEcosystemPrefix(spec, ecosystems);
	if (ecosystem.id !== (planned.ecosystem ?? ecosystems.default.id)) return false;
	// Text that is the name itself names every version, whatever the ecosystem
	// reads it as. Otherwise the ecosystem says what its spec names.
	if (text === planned.name) return true;
	const parsed = ecosystem.parseSpec(text);
	return (
		Result.isSuccess(parsed) &&
		parsed.success.name === planned.name &&
		planned.version !== undefined &&
		ecosystem.namesVersion(parsed.success.selector, planned.version)
	);
};

const keepChoice = (name: string) => {
	if (name === MANIFEST_FILE) {
		return {
			title: "Keep the manifest and skip this bundle",
			description: "Leave the entire output directory unchanged.",
		};
	}
	return {
		title: "Keep the existing file",
		description:
			name === README_FILE
				? "Write the rest of the bundle and keep this import guide."
				: "This bundle is not built; everything else still is.",
	};
};

/**
 * Asks about each colliding file in turn.
 *
 * "Always" ends the questions by switching the rest of the run to overwrite, so
 * re-bundling forty packages is not forty prompts.
 */
const askEach = (
	files: ReadonlyArray<string>,
	options: BundleContext,
	alreadyCleared: ReadonlySet<string>,
): Effect.Effect<OverwritePlan, never, Command.Environment> =>
	Effect.gen(function* () {
		const skip = new Set<string>();
		const overwrite = new Set(alreadyCleared);

		for (const [index, name] of files.entries()) {
			const answer = yield* select<OverwriteAnswer>({
				message:
					`${name} already exists in ${options.outDir}` +
					(files.length > 1 ? ` (${index + 1} of ${files.length})` : "") +
					". Replace it?",
				choices: [
					{
						...keepChoice(name),
						value: OverwriteAnswer.Keep,
					},
					{ title: "Replace it", value: OverwriteAnswer.Overwrite },
					{
						title: "Replace this and all remaining",
						value: OverwriteAnswer.Always,
						description: "Stop asking for the rest of this run.",
					},
				],
			});

			if (answer === OverwriteAnswer.Always) {
				return { force: true, skipExisting: skip, overwrite };
			}
			if (answer === OverwriteAnswer.Keep && name === MANIFEST_FILE) {
				return { force: false, skipExisting: new Set(files), overwrite };
			}
			if (answer === OverwriteAnswer.Keep) skip.add(name);
			else overwrite.add(name);
		}

		return { force: false, skipExisting: skip, overwrite };
	});
