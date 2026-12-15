export type { NpmEcosystemOptions, NpmManifestEntry, NpmManifestOptions } from "./ecosystem.js";
export { defaultNpmEcosystemOptions, NpmEcosystem, validatePackageName } from "./ecosystem.js";

export type { NpmEdgeMetadata } from "./enums/edge-kind.js";
export { DirectOnlyKind, EdgeKind, LockedRootKind } from "./enums/edge-kind.js";
export { LockfileFormat } from "./enums/lockfile-format.js";

export type { DependencyTarget } from "./dependency-range.js";
export { parseDependencyTarget } from "./dependency-range.js";

export { compareVersions, selectVersions } from "./versions.js";

export type { NpmConstraints } from "./platform.js";
export { isIncluded } from "./platform.js";

export type { NpmInputFileOptions } from "./input-file.js";
export { parseInputFile } from "./input-file.js";
export type { LockfileDetection } from "./lockfile/detect.js";
export { detectLockfile } from "./lockfile/detect.js";
export { formatByLockfileName, lockfileNamesFor } from "./lockfile/names.js";
export type { LockfileParseOptions } from "./lockfile/parse.js";
export { parseLockfile } from "./lockfile/parse.js";

export type { NpmRegistryOptions, NpmRegistryService } from "./registry.js";
export { encodePackageName, isTransient, layer, make, tarballUrl } from "./registry.js";

export type { RegistryEntry, UnaskedEntry } from "./registries.js";
export {
	formatRegistryEntry,
	parseRegistryEntry,
	registryCandidates,
	unaskedEntries,
} from "./registries.js";

export type { NpmDist, NpmManifest, NpmPackument } from "./packument.js";
export { parsePackument } from "./packument.js";

export { distHashes, parseIntegrity } from "./integrity.js";

export { packagePath, splitName, tarballFileName } from "./layout.js";

export { DEFAULT_REQUEST_TIMEOUT, preflightTimeoutFor } from "./timeouts.js";

// Defined in `@packall/core`, where a backend for any ecosystem reaches them.
// Exported here too, because this package's options and results are written
// in them.
export type { TlsSettings } from "@packall/core";
export {
	connectTimeoutFor,
	DEFAULT_PREFLIGHT_TIMEOUT,
	strictTls,
	TransportFailureVisibility,
} from "@packall/core";

export type { RetryPolicy } from "./retry.js";
export { defaultRetryPolicy, noRetry, retrying, scheduleFor } from "./retry.js";

export { describeTransport, transportHint } from "./transport-failure.js";

export type { LoadedNpmrc } from "./npmrc/service.js";
export { Npmrc } from "./npmrc/service.js";
export type { Credentials, NpmrcConfig } from "./npmrc/types.js";
export type { TlsConfig } from "./npmrc/tls.js";
export { tlsConfigFor } from "./npmrc/tls.js";
export { emptyNpmrc, mergeNpmrc, parseNpmrc } from "./npmrc/parse.js";
export { defaultRegistry, normalizeRegistry, registryForPackage } from "./npmrc/registry.js";
export {
	authorizationHeader,
	credentialKeys,
	credentialsFor,
	nerfDart,
} from "./npmrc/credentials.js";
