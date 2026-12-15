export type * from "./errors.js";
export {
	ArchiveError,
	AuthenticationError,
	IntegrityError,
	FilesMissingError,
	FilesRefusedError,
	InvalidInputFileError,
	InvalidSpecError,
	LockfileError,
	LockfileIncompleteError,
	LockfileOutOfDateError,
	NoMatchingVersionsError,
	OutputError,
	PlatformThresholdError,
	PackageNotFoundError,
	RegistryResponseError,
	RegistryResponseUnavailableError,
	RegistryUnreachableError,
	UnrecognizedInputFileError,
	VersionConflictError,
	VersionNotFoundError,
} from "./errors.js";

export { ArtifactKind } from "./enums/artifact-kind.js";
export { InputFileKind } from "./enums/input-file-kind.js";
export { Layout, Layouts } from "./enums/layout.js";
export { OutputProblem } from "./enums/output-problem.js";
export { Phase } from "./enums/phase.js";

export type { ValueOf } from "./types/value-of.js";
export { isRecord } from "./utils/is-record.js";
export { formatBytes } from "./utils/format-bytes.js";

// The tolerant decoders every boundary that reads untrusted JSON is built from:
// registry responses, manifests and lockfiles.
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
export { dedupeSpecs, formatSelector } from "./spec.js";

export type {
	BuiltFile,
	EdgeTarget,
	EnvironmentClosure,
	ImportGuideSection,
	IncludedFile,
	IndexFile,
	InputFileOptions,
	InputFileResult,
	LeftOutEnvironment,
	LockfileName,
	SpecParse,
	VersionSelection,
} from "./ecosystem/ecosystem.js";
export { Ecosystem } from "./ecosystem/ecosystem.js";
export type { Ecosystems } from "./ecosystem/ecosystems.js";
export {
	ecosystemOf,
	formatPackage,
	formatSpec,
	makeEcosystems,
	parseSpec,
	parseSpecs,
	prefixedEcosystemId,
	specEcosystem,
	splitEcosystemPrefix,
} from "./ecosystem/ecosystems.js";

export type { PlatformFilter, PlatformTarget } from "./platform.js";
export {
	allPlatforms,
	formatPlatformFilter,
	parsePlatformTarget,
	platformTargets,
} from "./platform.js";

export type { PlatformBytes, PlatformFiles } from "./platform-files.js";
export { DEFAULT_PLATFORM_THRESHOLD, formatSize } from "./platform-files.js";

export type { BundleOptions, ResolveOptions } from "./options.js";
export { defaultBundleOptions, defaultResolveOptions } from "./options.js";

export type {
	BuildRequirements,
	DistHash,
	Edge,
	FileMetadata,
	Packument,
	PackageDist,
	PackageManifest,
} from "./registry.js";
// `Registry.Service` and `Progress.Service` travel with their class through
// declaration merging, so the one name carries the tag and its shape.
export { layerRegistries, Registries, Registry } from "./registry.js";

// What a host's HTTP transport and a registry backend agree on, whichever
// ecosystem the backend speaks.
export { TransportFailureVisibility } from "./enums/transport-failure-visibility.js";
export type { TlsSettings } from "./transport.js";
export { connectTimeoutFor, DEFAULT_PREFLIGHT_TIMEOUT, strictTls } from "./transport.js";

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

export { HashEncoding } from "./enums/hash-encoding.js";
export type { IntegrityAlgorithm, VerificationResult } from "./integrity.js";
export { digestOf, hexDigestOf, verify as verifyIntegrity } from "./integrity.js";

// The packing backend. The Node implementation is deliberately *not* re-exported
// here — it pulls in `node:zlib` and `node:stream`, so reaching it has to be an
// explicit import of `@packall/core/node`.
export type { ArchiveResult, CreateArchiveOptions } from "./archive.js";
export { Archiver, createArchive, streamTar } from "./archive.js";

export type { PlacedGuideSection } from "./layout.js";
export {
	bundlePath,
	importGuide,
	MANIFEST_FILE,
	nestsByEcosystem,
	perSpecArchiveName,
	README_FILE,
	singleArchiveName,
} from "./layout.js";

export type { BundleManifest, ManifestEntry, ManifestFile } from "./manifest.js";
export { buildManifest, MANIFEST_VERSION, packageFiles, serializeManifest } from "./manifest.js";
export type { Inventory } from "./inventory.js";

export type {
	PackageKey,
	Reason,
	Resolution,
	ResolutionWarning,
	ResolvedPackage,
	RootResolution,
} from "./resolve.js";
export { indexPackages, packageKey, resolve } from "./resolve.js";

export type { LockedInput, LockedResolveOptions } from "./locked-resolve.js";
export { resolveLocked } from "./locked-resolve.js";

export type {
	LockedEdge,
	LockedPackage,
	LockedRoot,
	LockedTree,
	UnbundledPin,
} from "./lockfile/types.js";
export { lockedKey } from "./lockfile/key.js";

export { readInputFile } from "./input-file.js";
export { parseSpecFile, readSpecFile } from "./spec-file.js";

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
	outputEntries,
	plan,
	planLocked,
	planWithLocks,
	plannedOutputs,
	prepareResolved,
	summarize,
	withLayout,
} from "./bundle.js";
export { prepareFileBundle } from "./file-bundle.js";
