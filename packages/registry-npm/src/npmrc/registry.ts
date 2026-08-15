/**
 * Which registry a package is fetched from.
 *
 * This is why a single run can pull `@acme/*` from an internal Artifactory
 * repo and everything else from a public mirror.
 */
import type { NpmrcConfig } from "./types.js";

/** Ensures a registry URL ends in exactly one slash. */
export const normalizeRegistry = (registry: string): string =>
	`${registry.trim().replace(/\/+$/, "")}/`;

/** The default registry, unless a scope overrides it. */
export const defaultRegistry = (
	config: NpmrcConfig,
	fallback = "https://registry.npmjs.org/",
): string => normalizeRegistry(config.entries.get("registry") ?? fallback);

/** The registry for a package, honouring `@scope:registry` entries. */
export const registryForPackage = (
	config: NpmrcConfig,
	packageName: string,
	fallback?: string,
): string => {
	if (packageName.startsWith("@")) {
		const slash = packageName.indexOf("/");
		const scope = slash === -1 ? packageName : packageName.slice(0, slash);
		const scoped = config.entries.get(`${scope}:registry`);
		if (scoped !== undefined && scoped.length > 0) return normalizeRegistry(scoped);
	}
	return defaultRegistry(config, fallback);
};
