import { makeBundleCommand } from "@packall/host/cli";
import manifest from "../../package.json" with { type: "json" };
import { npmPlugin } from "./plugin.js";

/**
 * `npmb`: a bundling command fixed to npm. `packall` has npm too, so it
 * reproduces any `npmb` run.
 */
export const npmbCommand = makeBundleCommand({
	toolVersion: manifest.version,
	name: "npmb",
	ecosystems: [npmPlugin],
	companion: "packall",
});
