import type { PlatformFilter, PlatformTarget } from "@packall/core";

/** The platforms a package declares it installs on, as its manifest spells them. */
export type NpmConstraints = {
	readonly os?: ReadonlyArray<string> | undefined;
	readonly cpu?: ReadonlyArray<string> | undefined;
	readonly libc?: ReadonlyArray<string> | undefined;
};

/**
 * npm's `os`/`cpu`/`libc` fields use a list of allowed values, where a leading
 * `!` negates. An empty or absent list means "no constraint".
 *
 * The first wildcard or matching negation decides. A matching positive
 * still yields to a later negation. Without either shortcut, a list with
 * positive entries requires at least one match.
 */
const listAllows = (list: ReadonlyArray<string> | undefined, value: string): boolean => {
	if (list === undefined || list.length === 0) return true;

	let hasPositive = false;
	let positiveMatched = false;

	for (const entry of list) {
		const normalized = entry.trim().toLowerCase();
		if (normalized.length === 0) continue;
		if (normalized === "any" || normalized === "*") return true;

		if (normalized.startsWith("!")) {
			if (normalized.slice(1) === value) return false;
		} else {
			hasPositive = true;
			if (normalized === value) positiveMatched = true;
		}
	}

	return hasPositive ? positiveMatched : true;
};

export const matchesTarget = (constraints: NpmConstraints, target: PlatformTarget): boolean => {
	if (!listAllows(constraints.os, target.os)) return false;
	// An undefined cpu targets the whole OS, so any declared architecture qualifies.
	if (target.cpu !== undefined && !listAllows(constraints.cpu, target.cpu)) return false;
	if (target.libc !== undefined && !listAllows(constraints.libc, target.libc)) return false;
	return true;
};

/**
 * Always `true` under `All`, and when every value given was another ecosystem's own, such as a
 * wheel tag, which names no target npm reads.
 */
export const isIncluded = (constraints: NpmConstraints, filter: PlatformFilter): boolean => {
	if (filter._tag === "All" || filter.targets.length === 0) return true;
	return filter.targets.some((target) => matchesTarget(constraints, target));
};

const usableValues = (values: ReadonlyArray<string> | undefined): ReadonlyArray<string> =>
	(values ?? []).flatMap((value) => {
		const normalized = value.trim().toLowerCase();
		const usable = !normalized.startsWith("!") && normalized !== "any" && normalized !== "*";
		return usable ? normalized : [];
	});

/**
 * The `os` and `os-arch` targets a package declares. Negations, wildcards and a `cpu` with no `os`
 * name no platform to choose, so an empty result does not mean "installs anywhere".
 */
export const declaredPlatforms = (constraints: NpmConstraints): ReadonlyArray<string> => {
	const cpus = usableValues(constraints.cpu);
	return usableValues(constraints.os).flatMap((os) =>
		cpus.length === 0 ? os : cpus.map((cpu) => `${os}-${cpu}`),
	);
};
