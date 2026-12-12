import type { Command, Prompt } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type {
	Ecosystems,
	PlatformBytes,
	PlatformFiles,
	PlatformFilter,
	PlatformTarget,
	Resolution,
} from "@packall/core";
import { ecosystemOf, formatSize, parsePlatformTarget, platformTargets } from "@packall/core";
import type { Config } from "../config.js";
import { mayAsk } from "../modes.js";
import { multiSelect } from "./choice.js";

/**
 * The platforms the resolved packages are published for, as each package's
 * ecosystem names them.
 */
export const availablePlatforms = (
	resolution: Resolution,
	ecosystems: Ecosystems,
): ReadonlyArray<string> => {
	const found = new Set<string>();

	for (const pkg of resolution.packages) {
		const ecosystem = ecosystemOf(pkg.ecosystem, ecosystems);
		for (const platform of ecosystem.platformsOf(pkg.manifest)) found.add(platform);
	}

	return [...found].toSorted();
};

export type PlatformChoice = {
	readonly platforms: PlatformFilter;
	/** Whether the run asked about the bundle's size, which then needs no warning. */
	readonly askedAboutSize: boolean;
};

/**
 * Whether the size threshold asks: it was not given, and the
 * platform-specific files exceed the default.
 */
const asksAboutSize = (files: PlatformFiles | undefined, config: Config): boolean =>
	files !== undefined && files.exceeded && Option.isNone(config.platformThreshold);

/**
 * Whether the platform question is put: the size or `--interactive` asks it,
 * something can be asked, and `--platform` has not named the platforms.
 */
export const asksPlatforms = (
	config: Pick<Config, "interactive" | "yes" | "json" | "platform" | "dryRun" | "nonInteractive">,
	aboutSize: boolean,
	interactive: boolean,
): boolean =>
	(config.interactive || aboutSize) &&
	mayAsk(config, interactive) &&
	config.platform.length === 0;

const sizeQuestion = (files: PlatformFiles): string =>
	`This bundle would hold ${formatSize(files.bytes, files)} of ` +
	`platform-specific files for ${files.platforms.length} platforms, over ${files.threshold} MB. ` +
	`Keep which platforms? (none keeps every one)`;

/** Each platform as a choice, with what the bundle would hold with it alone where that was measured. */
const platformChoices = (
	available: ReadonlyArray<string>,
	measured: ReadonlyArray<PlatformBytes>,
): Array<Prompt.SelectChoice<string>> => {
	const width = Math.max(...available.map((platform) => platform.length));
	return available.map((platform) => {
		const size = measured.find((each) => each.platform === platform);
		return {
			title:
				size === undefined
					? platform
					: `${platform.padEnd(width)}  ${formatSize(size.bytes, size)}`,
			value: platform,
		};
	});
};

/** The filter for the platforms chosen, or `current` where none or every one was. */
export const narrowedTo = (
	chosen: ReadonlyArray<string>,
	available: ReadonlyArray<string>,
	current: PlatformFilter,
): PlatformFilter => {
	if (chosen.length === 0 || chosen.length === available.length) return current;
	const targets: ReadonlyArray<PlatformTarget> = chosen.flatMap(
		(platform) => parsePlatformTarget(platform) ?? [],
	);
	return targets.length === 0 ? current : platformTargets(targets);
};

/**
 * Offers the platforms this resolution contains, and narrows to the chosen set.
 *
 * Asked when the platform-specific files exceed the size threshold's default
 * and no threshold was given, or when `--interactive` is on, each choice with
 * what the bundle would hold narrowed to it. Never when `--platform` was
 * given, during a dry run, with prompts disabled, or when fewer than two
 * platforms are available. Selecting every platform or none keeps the
 * current filter.
 */
export const choosePlatforms = (
	resolution: Resolution,
	config: Config,
	current: PlatformFilter,
	ecosystems: Ecosystems,
	interactive: boolean,
): Effect.Effect<PlatformChoice, never, Command.Environment> =>
	Effect.gen(function* () {
		const unasked: PlatformChoice = { platforms: current, askedAboutSize: false };
		const files = resolution.platformFiles;
		const aboutSize = asksAboutSize(files, config);
		if (!asksPlatforms(config, aboutSize, interactive)) return unasked;

		const measured = files?.platforms ?? [];
		const available =
			measured.length > 0
				? measured.map((each) => each.platform)
				: availablePlatforms(resolution, ecosystems);
		if (available.length < 2) return unasked;

		const chosen = yield* multiSelect<string>({
			message:
				aboutSize && files !== undefined
					? sizeQuestion(files)
					: `${available.length} platforms are present in this closure. Bundle which?`,
			choices: platformChoices(available, measured),
		});
		return { platforms: narrowedTo(chosen, available, current), askedAboutSize: aboutSize };
	});
