import { cliConfig, makeBundleCommand } from "@packall/cli-core";
import { npmPlugin } from "./plugin.js";

/**
 * `npmb`: a bundling command fixed to npm. `packall` has npm too, so it
 * reproduces any `npmb` run.
 */
export const npmbCommand = makeBundleCommand({
	name: "npmb",
	ecosystems: [npmPlugin],
	companion: cliConfig.name,
});
