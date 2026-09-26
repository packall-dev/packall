import type { EcosystemId } from "./enums/ecosystem-id.js";

/** How a spec narrows down which version(s) of a package we want. */
export type Selector =
	/** An exact, fully-qualified version: `react@18.2.0`. */
	| { readonly _tag: "Exact"; readonly version: string }
	/** A semver range: `react@^18`, `react@>=17 <19`, `react@*`. */
	| { readonly _tag: "Range"; readonly range: string }
	/** A dist-tag: `react@latest`, `typescript@next`. */
	| { readonly _tag: "Tag"; readonly tag: string };

/** A parsed, validated package spec. */
export type PackageSpec = {
	/** The npm package name, including scope. */
	readonly name: string;
	/** What the user asked for after the `@`. */
	readonly selector: Selector;
	/**
	 * The ecosystem the spec named with a prefix, when that is not the run's
	 * default. Absent means the run's default, which is also how a spec with no
	 * prefix reads — so `npm:react` and `react` are the same spec when npm is
	 * the default.
	 */
	readonly ecosystem?: EcosystemId | undefined;
	/**
	 * The original string, prefix included, kept verbatim for error messages and
	 * the manifest.
	 */
	readonly raw: string;
};

/**
 * Renders a spec back into the canonical `name@selector` form, prefixed with
 * its ecosystem when that is not the run's default.
 */
export const formatSpec = (spec: PackageSpec): string => {
	const prefix = spec.ecosystem === undefined ? "" : `${spec.ecosystem}:`;
	return `${prefix}${spec.name}@${formatSelector(spec.selector)}`;
};

/** Human-readable form of just the selector part. */
export const formatSelector = (selector: Selector): string => {
	switch (selector._tag) {
		case "Exact":
			return selector.version;
		case "Range":
			return selector.range;
		case "Tag":
			return selector.tag;
	}
};

/**
 * Collapses duplicate specs, keeping the first occurrence.
 *
 * `npmb react react@latest` is a plausible thing to type and should not
 * download React twice.
 */
export const dedupeSpecs = (specs: ReadonlyArray<PackageSpec>): ReadonlyArray<PackageSpec> => {
	const seen = new Set<string>();
	const out: Array<PackageSpec> = [];
	for (const spec of specs) {
		const key = formatSpec(spec);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(spec);
	}
	return out;
};
