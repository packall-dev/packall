import pkgJson from "../../package.json" with { type: "json" };

export const cliConfig = {
	/** The command that bundles from every ecosystem, and the name a printed command falls back to. */
	name: "packall",
	/** Kept in step with package.json; recorded in every bundle manifest. */
	version: pkgJson.version,
} as const;
