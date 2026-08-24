/**
 * The manifest written into every bundle — the audit trail, answerable without
 * unpacking a single tarball. See `notes/requirements.md` § FR-10.
 */
import { bundlePath } from "./layout.js";
import type { BundleOptions } from "./options.js";
import { formatPlatformFilter } from "./platform.js";
import type { Resolution, ResolvedPackage } from "./resolve.js";
import { formatSpec } from "./spec.js";

/** Schema version, bumped when the shape changes incompatibly. */
export const MANIFEST_VERSION = 1;

export type ManifestEntry = {
	readonly name: string;
	readonly version: string;
	/** Path of this tarball inside the bundle. */
	readonly path: string;
	/** The URL it was downloaded from. */
	readonly tarball: string;
	/** SRI integrity string as advertised by the source registry, when present. */
	readonly integrity?: string | undefined;
	/** Legacy sha1, present on older published versions. */
	readonly shasum?: string | undefined;
	/** Actual size on disk, in bytes. */
	readonly bytes?: number | undefined;
	/** Human-readable justifications: `root:react@18.2.0`, `prod:scheduler@0.23.0`. */
	readonly reasons: ReadonlyArray<string>;
};

export type BundleManifest = {
	readonly manifestVersion: number;
	readonly tool: { readonly name: string; readonly version: string };
	readonly createdAt: string;
	readonly registry: { readonly kind: string; readonly url: string };
	/** What the user asked for, verbatim. */
	readonly requested: ReadonlyArray<string>;
	/** What each request expanded to. */
	readonly roots: ReadonlyArray<{
		readonly spec: string;
		readonly versions: ReadonlyArray<string>;
		readonly packageCount: number;
	}>;
	readonly options: {
		readonly layout: string;
		readonly optionalDependencies: boolean;
		readonly peerDependencies: boolean;
		readonly platforms: string;
		readonly allVersions: boolean;
		readonly includePrerelease: boolean;
		readonly integrityVerified: boolean;
	};
	readonly packages: ReadonlyArray<ManifestEntry>;
	readonly warnings: ReadonlyArray<string>;
	readonly totals: {
		readonly packages: number;
		readonly bytes: number;
	};
};

/** Renders a package's reasons into short, greppable strings. */
export const formatReasons = (pkg: ResolvedPackage): ReadonlyArray<string> =>
	pkg.reasons.map((reason) =>
		reason._tag === "Root" ? `root:${reason.spec}` : `${reason.kind}:${reason.from}`,
	);

/** Builds the manifest for a completed (or dry) run. */
export const buildManifest = (input: {
	readonly resolution: Resolution;
	/** Only the packages actually included in *this* archive. */
	readonly included: ReadonlyArray<ResolvedPackage>;
	readonly options: BundleOptions;
	readonly registry: { readonly kind: string; readonly url: string };
	readonly toolVersion: string;
	readonly sizes: ReadonlyMap<string, number>;
	readonly createdAt?: Date | undefined;
}): BundleManifest => {
	const includedNames = new Set(input.included.map((pkg) => `${pkg.name}@${pkg.version}`));

	const packages: ReadonlyArray<ManifestEntry> = input.included.map((pkg) => {
		const key = `${pkg.name}@${pkg.version}`;
		return {
			name: pkg.name,
			version: pkg.version,
			path: bundlePath(input.options.layout, pkg.name, pkg.version),
			tarball: pkg.manifest.dist.tarball,
			integrity: pkg.manifest.dist.integrity,
			shasum: pkg.manifest.dist.shasum,
			bytes: input.sizes.get(key),
			reasons: formatReasons(pkg),
		};
	});

	const totalBytes = packages.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0);

	return {
		manifestVersion: MANIFEST_VERSION,
		tool: { name: "packall", version: input.toolVersion },
		createdAt: (input.createdAt ?? new Date()).toISOString(),
		registry: input.registry,
		requested: input.resolution.roots.map((root) => formatSpec(root.spec)),
		roots: input.resolution.roots.map((root) => ({
			spec: formatSpec(root.spec),
			versions: root.versions,
			packageCount: root.closure.filter((key) => includedNames.has(key)).length,
		})),
		options: {
			layout: input.options.layout,
			optionalDependencies: input.options.scope.optional,
			peerDependencies: input.options.scope.peer,
			platforms: formatPlatformFilter(input.options.scope.platforms),
			allVersions: input.options.allVersions,
			includePrerelease: input.options.includePrerelease,
			integrityVerified: input.options.verifyIntegrity,
		},
		packages,
		warnings: input.resolution.warnings.map((warning) =>
			warning.from === undefined ? warning.message : `${warning.from}: ${warning.message}`,
		),
		totals: {
			packages: packages.length,
			bytes: totalBytes,
		},
	};
};

/** Serialises a manifest with stable key order and a trailing newline. */
export const serializeManifest = (manifest: BundleManifest): string =>
	`${JSON.stringify(manifest, null, 2)}\n`;
