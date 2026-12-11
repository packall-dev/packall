import type { Ecosystem } from "./ecosystem/ecosystem.js";
import { ecosystemOf, formatSpec } from "./ecosystem/ecosystems.js";
import { bundlePath, nestsByEcosystem } from "./layout.js";
import type { BundleOptions } from "./options.js";
import type { PackageKey, Resolution, ResolvedPackage, RootResolution } from "./resolve.js";
import { keyOf } from "./resolve.js";

/** Schema version, bumped when the shape changes incompatibly. */
export const MANIFEST_VERSION = 1;

/**
 * One file of a package. A package with several files has an entry for each,
 * alike in `name`, `version` and `reasons`.
 */
export type ManifestEntry = {
	readonly name: string;
	readonly version: string;
	/** File path relative to the bundle root. */
	readonly path: string;
	/** The registry's advertised file URL, before any rewrite or redirect. */
	readonly tarball: string;
	/** Actual size on disk, in bytes. */
	readonly bytes?: number | undefined;
	/** Human-readable justifications: `root:react@18.2.0`, `prod:scheduler@0.23.0`. */
	readonly reasons: ReadonlyArray<string>;
	/**
	 * What the package's ecosystem records about the file, such as the
	 * checksums its registry advertised, under the keys it chooses. They follow
	 * `tarball`.
	 */
	readonly [field: string]: unknown;
};

export type BundleManifest = {
	readonly manifestVersion: number;
	readonly tool: { readonly name: string; readonly version: string };
	readonly createdAt: string;
	readonly registry: { readonly kind: string; readonly url: string };
	/** Requested specs formatted in their ecosystems' syntax, with prefixes for non-default ecosystems. */
	readonly requested: ReadonlyArray<string>;
	/** What each request expanded to. */
	readonly roots: ReadonlyArray<{
		readonly spec: string;
		readonly versions: ReadonlyArray<string>;
		readonly packageCount: number;
		/** The environments the spec is bundled for, where its ecosystem names them: `Python 3.12`. */
		readonly environments?: ReadonlyArray<string> | undefined;
	}>;
	/**
	 * The options the run was made with. Each ecosystem in the run adds its own
	 * under the keys it chooses, after `layout`.
	 */
	readonly options: {
		readonly layout: string;
		readonly allVersions: boolean;
		readonly includePrerelease: boolean;
		readonly integrityVerified: boolean;
		readonly [option: string]: unknown;
	};
	readonly packages: ReadonlyArray<ManifestEntry>;
	readonly warnings: ReadonlyArray<string>;
	readonly totals: {
		/** Packages, not entries: a package with several files counts once. */
		readonly packages: number;
		readonly bytes: number;
	};
};

/** Renders a package's reasons into short, greppable strings. */
const formatReasons = (pkg: ResolvedPackage): ReadonlyArray<string> =>
	pkg.reasons.map((reason) =>
		reason._tag === "Root" ? `root:${reason.spec}` : `${reason.label}:${reason.from}`,
	);

/**
 * The environments of `ecosystem` its roots are bundled for, in the order
 * `environments()` lists them. A root that names none stands for every one.
 */
const environmentsOf = (
	ecosystem: Ecosystem,
	roots: ReadonlyArray<RootResolution>,
): ReadonlyArray<string | undefined> => {
	const all = ecosystem.environments();
	const named = roots.map((root) => root.environments);
	if (named.some((environments) => environments === undefined)) return all;
	const held = new Set(named.flat());
	return all.filter((environment) => environment !== undefined && held.has(environment));
};

/**
 * The options of every ecosystem a root resolved in, merged in root order,
 * each given the environments its roots are bundled for. A run with no roots
 * has the default ecosystem's, for every environment it has.
 */
const ecosystemOptions = (
	resolution: Resolution,
	options: BundleOptions,
): Readonly<Record<string, unknown>> => {
	const ids = new Set(resolution.roots.map((root) => root.ecosystem));
	const { default: fallback } = options.ecosystems;
	if (ids.size === 0) return fallback.manifestOptions(fallback.environments());

	return Object.assign(
		{},
		...[...ids].map((id) => {
			const ecosystem = ecosystemOf(id, options.ecosystems);
			const roots = resolution.roots.filter((root) => root.ecosystem === id);
			return ecosystem.manifestOptions(environmentsOf(ecosystem, roots));
		}),
	);
};

/** Builds the manifest for a completed (or dry) run. */
export const buildManifest = (input: {
	readonly resolution: Resolution;
	/** Only the packages actually included in *this* archive. */
	readonly included: ReadonlyArray<ResolvedPackage>;
	readonly options: BundleOptions;
	readonly registry: { readonly kind: string; readonly url: string };
	readonly toolVersion: string;
	/**
	 * Bytes on disk, by package key: one number for each of the package's
	 * files, in the order of `dists`.
	 */
	readonly sizes: ReadonlyMap<PackageKey, ReadonlyArray<number>>;
	readonly createdAt?: Date | undefined;
}): BundleManifest => {
	const includedKeys = new Set(input.included.map(keyOf));

	const nested = nestsByEcosystem(input.included);
	const packages: ReadonlyArray<ManifestEntry> = input.included.flatMap((pkg) => {
		const sizes = input.sizes.get(keyOf(pkg));
		const reasons = formatReasons(pkg);
		return pkg.manifest.dists.map((dist, index) => ({
			name: pkg.name,
			version: pkg.version,
			path: bundlePath(input.options.layout, pkg, dist, input.options.ecosystems, nested),
			tarball: dist.tarball,
			...ecosystemOf(pkg.ecosystem, input.options.ecosystems).manifestEntry(dist),
			bytes: sizes?.[index],
			reasons,
		}));
	});

	const totalBytes = packages.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0);

	return {
		manifestVersion: MANIFEST_VERSION,
		tool: { name: "packall", version: input.toolVersion },
		createdAt: (input.createdAt ?? new Date()).toISOString(),
		registry: input.registry,
		requested: input.resolution.roots.map((root) =>
			formatSpec(root.spec, input.options.ecosystems),
		),
		roots: input.resolution.roots.map((root) => ({
			spec: formatSpec(root.spec, input.options.ecosystems),
			versions: root.versions,
			packageCount: root.closure.filter((key) => includedKeys.has(key)).length,
			...(root.environments === undefined ? {} : { environments: root.environments }),
		})),
		options: {
			layout: input.options.layout,
			...ecosystemOptions(input.resolution, input.options),
			allVersions: input.options.allVersions,
			includePrerelease: input.options.includePrerelease,
			integrityVerified: input.options.verifyIntegrity,
		},
		packages,
		warnings: input.resolution.warnings.map((warning) =>
			warning.from === undefined ? warning.message : `${warning.from}: ${warning.message}`,
		),
		totals: {
			packages: input.included.length,
			bytes: totalBytes,
		},
	};
};

/** Serialises a manifest with stable key order and a trailing newline. */
export const serializeManifest = (manifest: BundleManifest): string =>
	`${JSON.stringify(manifest, null, 2)}\n`;
