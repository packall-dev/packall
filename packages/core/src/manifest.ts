import type { Ecosystem } from "./ecosystem/ecosystem.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf, formatSpec } from "./ecosystem/ecosystems.js";
import { Layout } from "./enums/layout.js";
import { bundlePath, nestsByEcosystem } from "./layout.js";
import type { BundleOptions } from "./options.js";
import { DEFAULT_PLATFORM_THRESHOLD } from "./platform-files.js";
import type { PackageKey, Resolution, ResolvedPackage, RootResolution } from "./resolve.js";
import { keyOf } from "./resolve.js";

/** Schema version, bumped when the shape changes incompatibly. */
export const MANIFEST_VERSION = 2;

/** One file of a package, as a bundle's manifest and `--json` record it. */
export type ManifestFile = {
	/** The file's name in its registry's own layout. */
	readonly filename: string;
	/** File path relative to the bundle root. */
	readonly path: string;
	/**
	 * The registry's advertised file URL, before any rewrite or redirect, with
	 * no user name or password. `<redacted>` when it does not parse as a URL.
	 */
	readonly url: string;
	/** Actual size on disk, in bytes. Absent before the file is downloaded. */
	readonly bytes?: number | undefined;
	/**
	 * What the package's ecosystem records about the file, such as the
	 * checksums its registry advertised, under the keys it chooses. They follow
	 * `url`.
	 */
	readonly [field: string]: unknown;
};

/** One package, with every file of it the bundle holds. */
export type ManifestEntry = {
	/** The id of the package's ecosystem: `npm`. */
	readonly ecosystem: string;
	readonly name: string;
	readonly version: string;
	/**
	 * The registry that answered for the package, present only when it is not
	 * the one `registries` names for the package's ecosystem. It carries no
	 * user name or password, and is `<redacted>` when it does not parse as a
	 * URL.
	 */
	readonly registry?: string | undefined;
	/** Human-readable justifications: `root:react@18.2.0`, `prod:scheduler@0.23.0`. */
	readonly reasons: ReadonlyArray<string>;
	readonly files: ReadonlyArray<ManifestFile>;
};

export type BundleManifest = {
	readonly manifestVersion: number;
	readonly tool: { readonly name: string; readonly version: string };
	readonly createdAt: string;
	/**
	 * A registry for each ecosystem in the run, by ecosystem id: the first one
	 * on the list of that ecosystem's first root, with no user name or
	 * password. A URL that does not parse is `<redacted>`.
	 */
	readonly registries: Readonly<Record<string, { readonly url: string }>>;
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
		/**
		 * The megabytes of platform-specific files the bundle was measured
		 * against. `source` is `explicit` when the run's options set them, as
		 * `--platform-threshold` does, which makes them a limit, and `default`
		 * for `DEFAULT_PLATFORM_THRESHOLD`. `0` measures nothing.
		 */
		readonly platformThreshold: {
			readonly mb: number;
			readonly source: "default" | "explicit";
		};
		readonly allVersions: boolean;
		readonly includePrerelease: boolean;
		readonly integrityVerified: boolean;
		readonly [option: string]: unknown;
	};
	readonly packages: ReadonlyArray<ManifestEntry>;
	readonly warnings: ReadonlyArray<string>;
	readonly totals: {
		readonly packages: number;
		/** The sum of every file's `bytes`. */
		readonly bytes: number;
	};
};

/**
 * `url` without the user name and password it carries, so a bundle does not
 * hold a registry's credentials. A URL with none is returned as it was, and
 * one that does not parse, whose credentials cannot be found, as `<redacted>`.
 */
const withoutCredentials = (url: string): string => {
	if (!URL.canParse(url)) return "<redacted>";
	const parsed = new URL(url);
	if (parsed.username === "" && parsed.password === "") return url;
	parsed.username = "";
	parsed.password = "";
	return parsed.href;
};

/** The size threshold the run measured against, as `options.platformThreshold` records it. */
const thresholdOption = (
	options: BundleOptions,
): BundleManifest["options"]["platformThreshold"] => ({
	mb: options.platformThreshold ?? DEFAULT_PLATFORM_THRESHOLD,
	source: options.platformThreshold === undefined ? "default" : "explicit",
});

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

/** The keys of a file that the engine writes, whatever an ecosystem's `manifestEntry` returns. */
const ENGINE_FILE_KEYS: ReadonlySet<string> = new Set(["filename", "path", "url", "bytes"]);

/**
 * The files of `pkg`, in the order of its `dists`. `nested` says whether the
 * bundle puts each ecosystem under a directory of its own, and `sizes` holds
 * the bytes on disk of each file, once it is downloaded.
 */
const filesOf = (
	pkg: ResolvedPackage,
	layout: Layout,
	ecosystems: Ecosystems,
	nested: boolean,
	sizes: ReadonlyArray<number> | undefined,
): ReadonlyArray<ManifestFile> => {
	const ecosystem = ecosystemOf(pkg.ecosystem, ecosystems);
	return pkg.manifest.dists.map((dist, index) => ({
		filename: dist.filename,
		path: bundlePath(layout, pkg, dist, ecosystems, nested),
		url: withoutCredentials(dist.tarball),
		...Object.fromEntries(
			Object.entries(ecosystem.manifestEntry(dist)).filter(
				([key]) => !ENGINE_FILE_KEYS.has(key),
			),
		),
		bytes: sizes?.[index],
	}));
};

/**
 * The files of each package in `resolution`, by package key, as the manifest
 * of the bundle holding the package records them. `sizes` holds the bytes on
 * disk of each package's files, in the order of its `dists`, once the run has
 * downloaded them.
 */
export const packageFiles = (
	resolution: Resolution,
	options: Pick<BundleOptions, "layout" | "ecosystems">,
	sizes?: ReadonlyMap<PackageKey, ReadonlyArray<number>>,
): ReadonlyMap<PackageKey, ReadonlyArray<ManifestFile>> => {
	// A `per-spec` archive holds one root's closure, which is one ecosystem's.
	const nested = options.layout !== Layout.PerSpec && nestsByEcosystem(resolution.packages);
	return new Map(
		resolution.packages.map((pkg) => {
			const key = keyOf(pkg);
			return [key, filesOf(pkg, options.layout, options.ecosystems, nested, sizes?.get(key))];
		}),
	);
};

/** Builds the manifest for a completed (or dry) run. */
export const buildManifest = (input: {
	readonly resolution: Resolution;
	/** Only the packages actually included in *this* archive. */
	readonly included: ReadonlyArray<ResolvedPackage>;
	readonly options: BundleOptions;
	/** The registry `registries` names for each ecosystem, by ecosystem id, in order. */
	readonly registries: ReadonlyMap<string, string>;
	readonly toolVersion: string;
	/**
	 * Bytes on disk, by package key: one number for each of the package's
	 * files, in the order of `dists`.
	 */
	readonly sizes: ReadonlyMap<PackageKey, ReadonlyArray<number>>;
	readonly createdAt?: Date | undefined;
}): BundleManifest => {
	const includedKeys = new Set(input.included.map(keyOf));
	const { layout, ecosystems } = input.options;

	const nested = nestsByEcosystem(input.included);
	const packages: ReadonlyArray<ManifestEntry> = input.included.map((pkg) => ({
		ecosystem: pkg.ecosystem,
		name: pkg.name,
		version: pkg.version,
		...(pkg.registry === input.registries.get(pkg.ecosystem)
			? {}
			: { registry: withoutCredentials(pkg.registry) }),
		reasons: formatReasons(pkg),
		files: filesOf(pkg, layout, ecosystems, nested, input.sizes.get(keyOf(pkg))),
	}));

	const totalBytes = packages
		.flatMap((entry) => entry.files)
		.reduce((sum, file) => sum + (file.bytes ?? 0), 0);

	return {
		manifestVersion: MANIFEST_VERSION,
		tool: { name: "packall", version: input.toolVersion },
		createdAt: (input.createdAt ?? new Date()).toISOString(),
		registries: Object.fromEntries(
			[...input.registries].map(([ecosystem, url]) => [
				ecosystem,
				{ url: withoutCredentials(url) },
			]),
		),
		requested: input.resolution.roots.map((root) => formatSpec(root.spec, ecosystems)),
		roots: input.resolution.roots.map((root) => ({
			spec: formatSpec(root.spec, ecosystems),
			versions: root.versions,
			packageCount: root.closure.filter((key) => includedKeys.has(key)).length,
			...(root.environments === undefined ? {} : { environments: root.environments }),
		})),
		options: {
			layout,
			...ecosystemOptions(input.resolution, input.options),
			platformThreshold: thresholdOption(input.options),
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
