import { Plugin } from "@packall/plugin";

/** Stands in for a team's own plugin. The film routes a package to it and never bundles one. */
export const acmePlugin = Plugin.make({
	id: "acme",
	version: "1.0.0",
	description: "Bundle packages from Acme's internal registry",
	examples: ["forecast-models"],
	settings: {},
	prepareBundle() {
		throw new Error("This example only shows routing.");
	},
});
