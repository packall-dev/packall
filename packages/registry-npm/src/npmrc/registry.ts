import type { NpmrcConfig } from "./types.js";

/** Ensures a registry URL ends in exactly one slash. */
export const normalizeRegistry = (registry: string): string =>
	`${registry.trim().replace(/\/+$/, "")}/`;

/** The default registry, unless a scope overrides it. */
export const defaultRegistry = (
	config: NpmrcConfig,
	fallback = "https://registry.npmjs.org/",
): string => normalizeRegistry(config.entries.get("registry") ?? fallback);

/** A package's scope with its `@`, or `undefined` for a package that has none. */
export const scopeOf = (packageName: string): string | undefined => {
	if (!packageName.startsWith("@")) return undefined;
	const slash = packageName.indexOf("/");
	return slash === -1 ? packageName : packageName.slice(0, slash);
};

/** The registry a `@scope:registry` entry gives a package, when its scope has one. */
export const scopedRegistry = (config: NpmrcConfig, packageName: string): string | undefined => {
	const scope = scopeOf(packageName);
	const scoped = scope === undefined ? undefined : config.entries.get(`${scope}:registry`);
	return scoped !== undefined && scoped.length > 0 ? normalizeRegistry(scoped) : undefined;
};

/** The registry for a package, honouring `@scope:registry` entries. */
export const registryForPackage = (
	config: NpmrcConfig,
	packageName: string,
	fallback?: string,
): string => scopedRegistry(config, packageName) ?? defaultRegistry(config, fallback);
