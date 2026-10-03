import pkgJson from "../package.json" with { type: "json" };

/** Kept in step with package.json; recorded in every bundle manifest. */
export const VERSION = pkgJson.version;

/** The command that bundles from every ecosystem, and the name a printed command falls back to. */
export const PACKALL = "packall";
