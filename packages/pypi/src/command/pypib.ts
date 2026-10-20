import { cliConfig, makeBundleCommand } from "@packall/cli-core";
import { pypiPlugin } from "./plugin.js";

/**
 * `pypib`: a bundling command fixed to PyPI. `packall` has PyPI too, so it
 * reproduces any `pypib` run.
 */
export const pypibCommand = makeBundleCommand({
	name: "pypib",
	ecosystems: [pypiPlugin],
	companion: cliConfig.name,
});
