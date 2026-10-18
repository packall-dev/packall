import type { Command } from "effect/cli";
import { Prompt } from "effect/cli";
import * as Effect from "effect/Effect";

import type { Ecosystems, PlatformFilter, PlatformTarget, Resolution } from "@packall/core";
import { ecosystemOf, parsePlatformTarget, platformTargets } from "@packall/core";
import type { Config } from "../config.js";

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

/**
 * Offers the platforms this resolution contains, and narrows to the chosen set.
 *
 * Only when `--interactive` is on, `--platform` was not already given, and
 * the ecosystems name at least two platforms the run could be narrowed to.
 * There is nothing to ask about otherwise. Answering with everything selected
 * is the same as not narrowing.
 */
export const choosePlatforms = (
	resolution: Resolution,
	config: Config,
	current: PlatformFilter,
	ecosystems: Ecosystems,
	interactive: boolean,
): Effect.Effect<PlatformFilter, never, Command.Environment> =>
	Effect.gen(function* () {
		const ask =
			config.interactive &&
			interactive &&
			!config.yes &&
			!config.json &&
			config.platform.length === 0;

		if (!ask) return current;

		const available = availablePlatforms(resolution, ecosystems);
		if (available.length < 2) return current;

		const chosen = yield* Prompt.run(
			Prompt.MultiSelect<string>({
				message: `${available.length} platforms are present in this closure. Bundle which?`,
				choices: available.map((platform) => ({ title: platform, value: platform })),
			}),
		).pipe(Effect.orElseSucceed((): Array<string> => []));

		// Nothing picked, or everything picked: both mean "do not narrow".
		if (chosen.length === 0 || chosen.length === available.length) return current;

		const targets: ReadonlyArray<PlatformTarget> = chosen.flatMap(
			(platform) => parsePlatformTarget(platform) ?? [],
		);

		return targets.length === 0 ? current : platformTargets(targets);
	});
