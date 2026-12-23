import type { Command } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { Resolution } from "@packall/core";
import { Layout, summarize } from "@packall/core";
import type { Config } from "../config.js";
import { DEFAULT_LAYOUT_PROMPT_THRESHOLD } from "../descriptors.js";
import { pluralize } from "../format.js";
import { mayAsk } from "../modes.js";
import { select } from "./choice.js";

/** Duplication at or above which `single` is a materially smaller bundle. */
const DUPLICATION_PROMPT_RATIO = 2;

export type LayoutDecision =
	| { readonly _tag: "Keep" }
	| { readonly _tag: "Ask" }
	/** A threshold was given, so the question is already answered. */
	| { readonly _tag: "Switch"; readonly layout: Layout };

export type LayoutInput = {
	readonly explicitLayout: boolean;
	readonly yes: boolean;
	readonly json: boolean;
	readonly dryRun: boolean;
	readonly nonInteractive?: boolean | undefined;
	readonly interactive: boolean;
	/**
	 * `--layout-threshold`. Absent asks at `DEFAULT_LAYOUT_PROMPT_THRESHOLD`. Present switches
	 * instead of asking, so it also works under `--yes`, `--json` or a pipe.
	 */
	readonly threshold: Option.Option<number>;
	readonly perSpecArchives: number;
	readonly perSpecEntries: number;
	readonly uniquePackages: number;
};

/**
 * Whether `single` would materially improve this resolution: too many separate archives to import
 * one at a time, or closures that overlap heavily. Entry count alone is a bad signal, because a few
 * ordinary packages can bring hundreds of dependencies without duplicating any.
 */
const exceeds = (input: LayoutInput, threshold: number): boolean => {
	if (threshold <= 0) return false;

	// Compares the roots, not the packages the dependency walk found under them.
	if (input.perSpecArchives > threshold) return true;

	if (input.uniquePackages === 0) return false;
	return input.perSpecEntries / input.uniquePackages >= DUPLICATION_PROMPT_RATIO;
};

export const decideLayout = (input: LayoutInput): LayoutDecision => {
	if (input.explicitLayout) return { _tag: "Keep" };

	const given = Option.getOrUndefined(input.threshold);

	if (given !== undefined) {
		// `0` declines both asking and switching.
		return exceeds(input, given) ? { _tag: "Switch", layout: Layout.Single } : { _tag: "Keep" };
	}

	if (!mayAsk(input, input.interactive)) return { _tag: "Keep" };

	return exceeds(input, DEFAULT_LAYOUT_PROMPT_THRESHOLD) ? { _tag: "Ask" } : { _tag: "Keep" };
};

export const chooseLayout = (
	resolution: Resolution,
	config: Config,
	current: Layout,
	interactive: boolean,
): Effect.Effect<Layout, never, Command.Environment> =>
	Effect.gen(function* () {
		const summary = summarize(resolution);

		const decision = decideLayout({
			explicitLayout: Option.isSome(config.layout),
			yes: config.yes,
			json: config.json,
			dryRun: config.dryRun,
			nonInteractive: config.nonInteractive,
			interactive,
			threshold: config.layoutThreshold,
			perSpecArchives: summary.perSpecArchives,
			perSpecEntries: summary.perSpecEntries,
			uniquePackages: summary.uniquePackages,
		});

		if (decision._tag === "Keep") return current;
		if (decision._tag === "Switch") return decision.layout;

		const duplication = summary.perSpecEntries / Math.max(1, summary.uniquePackages);

		return yield* select<Layout>({
			message:
				`This will write ${pluralize(summary.perSpecArchives, "archive")} holding ` +
				`${summary.perSpecEntries} entries in total, but only ` +
				`${pluralize(summary.uniquePackages, "distinct package")} ` +
				`(~${duplication.toFixed(1)}× duplication). How should it be laid out?`,
			choices: [
				{
					title: `per-spec — ${summary.perSpecArchives} tarballs, import and roll back one at a time`,
					value: Layout.PerSpec,
					description: "The default. Larger on disk, but each package stays independent.",
				},
				{
					title: `single — one tarball, ${summary.uniquePackages} packages, deduplicated`,
					value: Layout.Single,
					description:
						"Smallest output and one import step. All-or-nothing to roll back.",
				},
				{
					title: "dir — unpacked tree, no archive",
					value: Layout.Dir,
					description: "For `jf rt upload` or rsync straight out of the directory.",
				},
				{
					title: "flat — every tarball in one directory, no archive",
					value: Layout.Flat,
					description: "For tooling that globs `*.tgz` out of one directory.",
				},
			],
		});
	});
