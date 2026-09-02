/**
 * `@packall/core` — the registry-agnostic bundling engine.
 *
 * Nothing in here knows about npm specifically. Point it at any implementation
 * of the `Registry` service and it will resolve, download, verify and package
 * a dependency closure.
 *
 * This is the package's whole public API. Everything not named here is an
 * implementation detail, including modules that happen to be reachable.
 */

export type * from "./errors.js";
export {
	ArchiveError,
	AuthenticationError,
	IntegrityError,
	InvalidInputFileError,
	InvalidSpecError,
	LockfileError,
	LockfileIncompleteError,
	LockfileOutOfDateError,
	NoMatchingVersionsError,
	OutputError,
	PackageNotFoundError,
	RegistryResponseError,
	RegistryResponseUnavailableError,
	RegistryUnreachableError,
	VersionNotFoundError,
} from "./errors.js";

export { ArtifactKind } from "./enums/artifact-kind.js";
export { DirectOnlyKind, EdgeKind, LockedRootKind } from "./enums/edge-kind.js";
export { InputFileKind } from "./enums/input-file-kind.js";
export { Layout, Layouts } from "./enums/layout.js";
export { LockfileFormat } from "./enums/lockfile-format.js";
export { Phase } from "./enums/phase.js";

export type { ValueOf } from "./types/value-of.js";
export { isRecord } from "./utils/is-record.js";

// The tolerant decoders every boundary that reads untrusted JSON is built from
// — registry responses here, package.json and lockfiles inside the engine.
export {
	OptionalFlagRecordOrAbsentSchema,
	OptionalFlagRecordSchema,
	OptionalStringArraySchema,
	OptionalStringRecordSchema,
	StringArraySchema,
	StringRecordSchema,
	tolerant,
} from "./schemas/lenient.js";

export type { PackageSpec, Selector } from "./spec.js";
export { dedupeSpecs, formatSelector, formatSpec, parseSpec, parseSpecs } from "./spec.js";

export type { DependencyTarget } from "./dependency-range.js";
export { parseDependencyTarget } from "./dependency-range.js";

export type { PlatformConstraints, PlatformFilter, PlatformTarget } from "./platform.js";
export {
	allPlatforms,
	formatPlatformFilter,
	isIncluded,
	parsePlatformTarget,
	platformTargets,
} from "./platform.js";

export type { BundleOptions, DependencyScope, ResolveOptions } from "./options.js";
export { defaultBundleOptions, defaultResolveOptions, defaultScope } from "./options.js";

export type { Packument, PackageDist, PackageManifest } from "./registry.js";
// `Registry.Service` and `Progress.Service` travel with their class through
// declaration merging, so the one name carries the tag and its shape.
export { Registry } from "./registry.js";

export type { ProgressEvent } from "./progress.js";
// Aliased: `emit` and `layerSilent` say what they do inside `progress.ts`, and
// nothing at all on a package's public surface.
export {
	emit as emitProgress,
	layerCallback as layerCallbackProgress,
	layerSilent as layerSilentProgress,
	makeCollector as makeProgressCollector,
	Progress,
} from "./progress.js";

export type { IntegrityAlgorithm, IntegrityHash, VerificationResult } from "./integrity.js";
export { digestOf, hexDigestOf, parseIntegrity, verify as verifyIntegrity } from "./integrity.js";

// The packing backend. The Node implementation is deliberately *not* re-exported
// here — it lives behind `@packall/core/node`, because it pulls in `node-tar` and
// reaching it has to be an explicit act so importing the engine stays safe in a
// browser.
export type { ArchiveResult, CreateArchiveOptions } from "./archive.js";
export { Archiver, createArchive } from "./archive.js";

export {
	importGuide,
	MANIFEST_FILE,
	packagePath,
	perSpecArchiveName,
	README_FILE,
	singleArchiveName,
	splitName,
	tarballFileName,
} from "./layout.js";

export type { BundleManifest, ManifestEntry } from "./manifest.js";
export { buildManifest, MANIFEST_VERSION, serializeManifest } from "./manifest.js";

export type {
	PackageKey,
	Reason,
	Resolution,
	ResolutionWarning,
	ResolvedPackage,
	RootResolution,
} from "./resolve.js";
export { indexPackages, packageKey, resolve, selectVersions } from "./resolve.js";

export type { LockedResolveOptions } from "./locked-resolve.js";
export { resolveLocked } from "./locked-resolve.js";

export type { LockfileDetection } from "./lockfile/detect.js";
export { detectLockfile } from "./lockfile/detect.js";
export type {
	LockedEdge,
	LockedPackage,
	LockedRoot,
	LockedTree,
	LockfileParseOptions,
} from "./lockfile/types.js";
export { formatByLockfileName, lockfileNamesFor } from "./lockfile/names.js";
export { parseLockfile } from "./lockfile/parse.js";

export type { InputFileOptions, InputFileResult } from "./input-file.js";
export { defaultInputFileOptions, parseInputFile, readInputFile } from "./input-file.js";

export type {
	BundleArtifact,
	BundleContext,
	BundleResult,
	PlannedOutput,
	PlanSummary,
} from "./bundle.js";
export {
	bundle,
	bundleLocked,
	bundleResolved,
	plan,
	planLocked,
	plannedOutputs,
	summarize,
	withLayout,
} from "./bundle.js";
