import * as Equal from "effect/Equal";

import type { Ecosystem } from "./ecosystem/ecosystem.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf, formatSpec } from "./ecosystem/ecosystems.js";
import { Layout } from "./enums/layout.js";
import { OutputError } from "./errors.js";
import type { StagedFile } from "./inventory.js";
import { bundlePath, DEFAULT_TOOL_NAME, nestsByEcosystem } from "./layout.js";
import type { BundleOptions } from "./options.js";
import { DEFAULT_PLATFORM_THRESHOLD } from "./platform-files.js";
import type { ProjectedPackage } from "./projection.js";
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
	/** The producing command and the version of the package that provides it. */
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
	 * Ecosystems contribute options after `layout` in first-root order.
	 * Shared keys appear once and must have the same JSON value.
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
	threshold: BundleOptions["platformThreshold"],
): BundleManifest["options"]["platformThreshold"] => ({
	mb: threshold ?? DEFAULT_PLATFORM_THRESHOLD,
	source: threshold === undefined ? "default" : "explicit",
});

/** Renders a package's reasons into short, greppable strings. */
const formatReasons = (pkg: Pick<ResolvedPackage, "reasons">): ReadonlyArray<string> =>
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

const engineOptions = (options: BundleOptions) => ({
	layout: options.layout,
	platformThreshold: thresholdOption(options.platformThreshold),
	allVersions: options.allVersions,
	includePrerelease: options.includePrerelease,
	integrityVerified: options.verifyIntegrity,
});

export const manifestOptions = (
	resolution: Resolution,
	options: BundleOptions,
	checkExtension?: CheckExtension,
) => mergeOptions(resolution, options, engineOptions(options), checkExtension);

function mergeOptions(
	resolution: Resolution,
	options: BundleOptions,
	engine: ReturnType<typeof engineOptions>,
	checkExtension?: CheckExtension,
): BundleManifest["options"] {
	const ids = new Set(resolution.roots.map((root) => root.ecosystem));
	const { default: fallback } = options.ecosystems;
	const entries = new Map<string, unknown>();
	const append = (fields: Readonly<Record<string, unknown>>) => {
		// The host must see even fields that would disappear in JSON.
		checkExtension?.("options", fields);
		const contribution = { ...fields };
		const reserved = Object.keys(engine).find(
			(key) => Object.hasOwn(contribution, key) || Object.hasOwn(fields, key),
		);
		if (reserved)
			throw new OutputError(options.outDir, `reserved manifest option "${reserved}"`);
		if (typeof contribution["toJSON"] === "function")
			throw new OutputError(options.outDir, "cannot replace the manifest options serializer");
		// Compare and retain the JSON values before another adapter can mutate them.
		const snapshot: Record<string, unknown> = JSON.parse(JSON.stringify(contribution));
		for (const [key, value] of Object.entries(snapshot)) {
			if (entries.has(key) && !Equal.equals(entries.get(key), value))
				throw new OutputError(options.outDir, `conflicting manifest option "${key}"`);
			entries.set(key, value);
		}
	};
	if (ids.size === 0) append(fallback.manifestOptions(fallback.environments()));
	for (const id of ids) {
		const ecosystem = ecosystemOf(id, options.ecosystems);
		const roots = resolution.roots.filter((root) => root.ecosystem === id);
		append(ecosystem.manifestOptions(environmentsOf(ecosystem, roots)));
	}
	const { layout, ...rest } = engine;
	return { layout, ...Object.fromEntries(entries), ...rest };
}

/** The keys of a file that the engine writes, whatever an ecosystem's `manifestEntry` returns. */
const ENGINE_FILE_KEYS: ReadonlySet<string> = new Set(["filename", "path", "url", "bytes"]);

const manifestFile = (
	filename: string,
	path: string,
	url: string,
	metadata: Readonly<Record<string, unknown>>,
	bytes: number | undefined,
): ManifestFile => ({
	filename,
	path,
	url: withoutCredentials(url),
	...Object.fromEntries(Object.entries(metadata).filter(([key]) => !ENGINE_FILE_KEYS.has(key))),
	bytes,
});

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
	return pkg.manifest.dists.map((dist, index) =>
		manifestFile(
			dist.filename,
			bundlePath(layout, pkg, dist, ecosystems, nested),
			dist.tarball,
			ecosystem.manifestEntry(dist),
			sizes?.[index],
		),
	);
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

/**
 * Builds the manifest for a completed or dry run. Throws `OutputError` if
 * an ecosystem supplies `layout`, `platformThreshold`, `allVersions`,
 * `includePrerelease` or `integrityVerified`, or if registrations disagree
 * on a shared option. Shared values must match as JSON, ignoring object
 * key order and preserving array order.
 */
export const buildManifest = (input: {
	readonly resolution: Resolution;
	/** Only the packages actually included in *this* archive. */
	readonly included: ReadonlyArray<ResolvedPackage>;
	readonly options: BundleOptions;
	/** The registry `registries` names for each ecosystem, by ecosystem id, in order. */
	readonly registries: ReadonlyMap<string, string>;
	/** Producer recorded in the bundle. Defaults to `packall`.
	 * @since next
	 */
	readonly toolName?: string | undefined;
	readonly toolVersion: string;
	/**
	 * Bytes on disk, by package key: one number for each of the package's
	 * files, in the order of `dists`.
	 */
	readonly sizes: ReadonlyMap<PackageKey, ReadonlyArray<number>>;
	readonly createdAt?: Date | undefined;
}): BundleManifest => {
	const nested = nestsByEcosystem(input.included);
	const { options, registries, toolName, toolVersion, createdAt } = input;
	const engine = engineOptions(options);
	const included = input.included.map((pkg) => ({
		...pkg,
		reasons: formatReasons(pkg),
		files: filesOf(pkg, engine.layout, options.ecosystems, nested, input.sizes.get(keyOf(pkg))),
	}));
	const requests = manifestRequests(
		input.resolution,
		options.ecosystems,
		input.included.map(keyOf),
	);
	return assembleManifest(
		{ registries, toolName, toolVersion, createdAt },
		requests,
		mergeOptions(input.resolution, options, engine),
		included,
	);
};

export type CheckExtension = (
	kind: "options" | "file",
	fields: Readonly<Record<string, unknown>>,
) => void;

type ManifestContext = Pick<
	Parameters<typeof buildManifest>[0],
	"registries" | "toolName" | "toolVersion" | "createdAt"
>;

function manifestRequests(
	resolution: Resolution,
	ecosystems: Ecosystems,
	included: readonly PackageKey[],
) {
	const includedKeys = new Set(included);
	const roots = resolution.roots.map((root) => ({
		spec: formatSpec(root.spec, ecosystems),
		versions: [...root.versions],
		packageCount: root.closure.filter((key) => includedKeys.has(key)).length,
		...(root.environments === undefined ? {} : { environments: [...root.environments] }),
	}));
	return {
		requested: roots.map((root) => root.spec),
		roots,
		warnings: resolution.warnings.map((warning) =>
			warning.from === undefined ? warning.message : `${warning.from}: ${warning.message}`,
		),
	};
}

// Capture every view's report fields before any adapter contributes options.
export function prepareManifest(
	resolution: Resolution,
	ecosystems: Ecosystems,
	included: readonly ProjectedPackage[],
	checkExtension?: CheckExtension,
) {
	const requests = manifestRequests(
		resolution,
		ecosystems,
		included.map(({ instance }) => instance.id),
	);
	const packages = included.map(({ registration, instance, files }) => ({
		ecosystem: registration,
		name: instance.name,
		version: instance.version,
		registry: instance.registry,
		reasons: formatReasons(instance),
		files: files.map(({ payload, path, metadata }) => {
			if (!("url" in payload.source)) throw new Error("Missing manifest file URL");
			checkExtension?.("file", metadata);
			return {
				id: payload.id,
				entry: manifestFile(
					payload.filename,
					path,
					payload.source.url,
					metadata,
					undefined,
				),
			};
		}),
	}));
	return { requests, packages };
}

export function projectedManifest(
	input: ManifestContext,
	report: ReturnType<typeof prepareManifest>,
	options: BundleManifest["options"],
	staged: ReadonlyMap<string, StagedFile>,
) {
	const packages = report.packages.map(({ files, ...pkg }) => ({
		...pkg,
		files: files.map(({ id, entry }) => {
			const file = staged.get(id);
			if (file === undefined) throw new Error("Missing manifest file evidence");
			return { ...entry, bytes: file.bytes };
		}),
	}));
	return assembleManifest(input, report.requests, options, packages);
}

const assembleManifest = (
	input: ManifestContext,
	requests: ReturnType<typeof manifestRequests>,
	options: BundleManifest["options"],
	included: readonly (ManifestEntry & { readonly registry: string })[],
): BundleManifest => {
	const packages: ReadonlyArray<ManifestEntry> = included.map((pkg) => ({
		ecosystem: pkg.ecosystem,
		name: pkg.name,
		version: pkg.version,
		...(pkg.registry === input.registries.get(pkg.ecosystem)
			? {}
			: { registry: withoutCredentials(pkg.registry) }),
		reasons: pkg.reasons,
		files: pkg.files,
	}));

	const totalBytes = packages
		.flatMap((entry) => entry.files)
		.reduce((sum, file) => sum + (file.bytes ?? 0), 0);

	return {
		manifestVersion: MANIFEST_VERSION,
		tool: { name: input.toolName ?? DEFAULT_TOOL_NAME, version: input.toolVersion },
		createdAt: (input.createdAt ?? new Date()).toISOString(),
		registries: Object.fromEntries(
			[...input.registries].map(([ecosystem, url]) => [
				ecosystem,
				{ url: withoutCredentials(url) },
			]),
		),
		requested: requests.requested,
		roots: requests.roots,
		options,
		packages,
		warnings: requests.warnings,
		totals: {
			packages: packages.length,
			bytes: totalBytes,
		},
	};
};

/** Serialises a manifest with stable key order and a trailing newline. */
export const serializeManifest = (manifest: BundleManifest): string =>
	`${JSON.stringify(manifest, null, 2)}\n`;
