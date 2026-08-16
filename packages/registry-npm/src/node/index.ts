/**
 * `@packall/registry-npm/node` — `.npmrc` discovery.
 *
 * The npm protocol is portable; finding the machine's configuration is not.
 * Reading the places npm reads means a home directory, a working directory and
 * an environment, so it lives here rather than in the main barrel — which stays
 * safe to import in a browser.
 *
 * A browser does not discover an `.npmrc`; it is handed one. Parsing that text
 * is `parseNpmrc`, which is portable and exported from the main entry point.
 *
 * This is the entry point's whole public API.
 */

export type { LoadedNpmrc } from "./load.js";
export { load as loadNpmrc } from "./load.js";

export type { ResolvedTls } from "./tls.js";
export { resolveTls } from "./tls.js";
