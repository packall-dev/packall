import { makeBundleCommand } from "@packall/host/cli";
import manifest from "../../package.json" with { type: "json" };
import { pypiPlugin } from "./plugin.js";

/**
 * `pypib`: a bundling command fixed to PyPI, which is experimental. `packall
 * --experimental pypi` reproduces any `pypib` run.
 */
export const pypibCommand = makeBundleCommand({
	toolVersion: manifest.version,
	name: "pypib",
	ecosystems: [pypiPlugin],
	companion: "packall",
	experimental: true,
});
