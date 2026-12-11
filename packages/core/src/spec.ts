/** The owning ecosystem interprets version strings, range syntax, and tag names. */
export type Selector =
	/** A single version identifier, as in `react@18.2.0` or a pinned lockfile entry. */
	| { readonly _tag: "Exact"; readonly version: string }
	/**
	 * A constraint in the ecosystem's version syntax, such as `^18` in
	 * `react@^18` or `<4,>=2.5` in `idna<4,>=2.5`. PyPI also reads `==`
	 * specifiers as ranges because they can match more than one version.
	 */
	| { readonly _tag: "Range"; readonly range: string }
	/** A named selection, such as npm's `next` tag or PyPI's `latest` for a bare project name. */
	| { readonly _tag: "Tag"; readonly tag: string };

/** A parsed, validated package spec. */
export type PackageSpec = {
	/** The name in the ecosystem's lookup form, such as `@scope/name` or a normalized PyPI project name. */
	readonly name: string;
	/** The ecosystem supplies its default selection when the spec omits a version constraint or tag. */
	readonly selector: Selector;
	/**
	 * What the spec asks of the package beyond a version, as its ecosystem names
	 * them, such as the extras of a Python requirement: `socks` in
	 * `requests[socks]`. They decide which of the package's own edges are
	 * followed. Absent or empty when the spec asks for none.
	 */
	readonly features?: ReadonlyArray<string> | undefined;
	/**
	 * Which of its ecosystem's environments the spec applies in, as the
	 * ecosystem wrote it, such as a Python requirement's environment marker:
	 * `python_version < "3.11"` in `tomli; python_version < "3.11"`. The engine
	 * carries it and hands it back to the ecosystem. Absent when the spec
	 * applies in every one.
	 */
	readonly condition?: string | undefined;
	/**
	 * The id of the ecosystem the spec named with a prefix, when that is not the
	 * run's default. Absent means the run's default, which is also how a spec with
	 * no prefix reads — so `npm:react` and `react` are the same spec when npm is
	 * the default.
	 */
	readonly ecosystem?: string | undefined;
	/**
	 * The input as supplied, including any ecosystem prefix, for diagnostics.
	 * Manifests record the formatted spec.
	 */
	readonly raw: string;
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

/** Features as one key, whatever their order: `a,b` for both `[b, a]` and `[a, b, a]`. */
export const featureKey = (features: ReadonlyArray<string> | undefined): string =>
	[...new Set(features)].toSorted().join(",");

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
		const key = JSON.stringify([
			spec.ecosystem ?? "",
			spec.name,
			featureKey(spec.features),
			formatSelector(spec.selector),
			spec.condition ?? null,
		]);
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(spec);
	}
	return out;
};
