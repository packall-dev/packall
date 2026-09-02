/**
 * `@packall/registry-npm` — the npm-protocol backend for the bundler.
 *
 * Implements `@packall/core`'s `Registry` service against the plain npm
 * registry API, which is what Artifactory, Nexus, Verdaccio, GitHub Packages
 * and registry.npmjs.org all serve. Includes `.npmrc` discovery, per-scope
 * registries, bearer/basic auth, bounded timeouts and transient-only retries.
 *
 * This is the package's whole public API.
 */

export type { NpmRegistryOptions } from "./registry.js";
export {
	encodePackageName,
	isTransient,
	layer,
	make,
	tarballUrl,
	TransportFailureVisibility,
} from "./registry.js";

export { parsePackument } from "./packument.js";

export {
	connectTimeoutFor,
	DEFAULT_PREFLIGHT_TIMEOUT,
	DEFAULT_REQUEST_TIMEOUT,
	preflightTimeoutFor,
} from "./timeouts.js";

export type { RetryPolicy } from "./retry.js";
export { defaultRetryPolicy, noRetry, retrying, scheduleFor } from "./retry.js";

export { describeTransport, transportHint } from "./transport-failure.js";

export type { Credentials, NpmrcConfig } from "./npmrc/types.js";
export type { TlsConfig, TlsSettings } from "./npmrc/tls.js";
export { strictTls, tlsConfigFor } from "./npmrc/tls.js";
export { emptyNpmrc, mergeNpmrc, parseNpmrc } from "./npmrc/parse.js";
export { defaultRegistry, normalizeRegistry, registryForPackage } from "./npmrc/registry.js";
export {
	authorizationHeader,
	credentialKeys,
	credentialsFor,
	nerfDart,
} from "./npmrc/credentials.js";
