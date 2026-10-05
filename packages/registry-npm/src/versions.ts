import semver from "semver";

import type { Packument, Selector, VersionSelection } from "@packall/core";
import { NoMatchingVersionsError, VersionNotFoundError } from "@packall/core";

/**
 * Orders two versions as semver does. A version that is not valid semver
 * sorts as text, so an odd tag from a private registry still has a place.
 */
export const compareVersions = (a: string, b: string): number =>
	semver.valid(a) && semver.valid(b) ? semver.compare(a, b) : a.localeCompare(b);

/**
 * Turns a selector into the concrete version(s) it names.
 *
 * `all` controls whether a range collapses to its best match — npm's behaviour,
 * and what you always want for a transitive dependency — or expands to every
 * satisfying published version, which is what `--all-versions` is for.
 *
 * Throws `VersionNotFoundError` when an exact version is not published, and
 * `NoMatchingVersionsError` when nothing satisfies a range or a tag.
 */
export const selectVersions = (
	packument: Packument,
	selector: Selector,
	selection: VersionSelection,
): ReadonlyArray<string> => {
	const available = Object.keys(packument.versions);

	switch (selector._tag) {
		case "Exact": {
			if (!Object.hasOwn(packument.versions, selector.version)) {
				throw new VersionNotFoundError(
					packument.name,
					selector.version,
					available.toSorted(compareVersions),
				);
			}
			return [selector.version];
		}

		case "Tag": {
			const version = packument.distTags[selector.tag];
			if (version === undefined || !Object.hasOwn(packument.versions, version)) {
				throw new NoMatchingVersionsError(
					packument.name,
					selector.tag,
					available.toSorted(compareVersions),
				);
			}
			return [version];
		}

		case "Range": {
			const satisfying = available
				.filter((version) =>
					semver.satisfies(version, selector.range, {
						loose: true,
						includePrerelease: selection.includePrerelease,
					}),
				)
				.toSorted(semver.rcompare);

			const [best] = satisfying;
			if (best === undefined) {
				throw new NoMatchingVersionsError(
					packument.name,
					selector.range,
					available.toSorted(compareVersions),
				);
			}

			if (!selection.all) return [best];

			return selection.maxVersions !== undefined && selection.maxVersions > 0
				? satisfying.slice(0, selection.maxVersions)
				: satisfying;
		}
	}
};
