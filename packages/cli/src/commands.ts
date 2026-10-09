import { makeBundleCommand } from "./command.js";
import { cliConfig } from "./configs/cli.config.js";
import type { FlagDescriptor } from "./descriptors.js";
import { descriptorsFor } from "./plugin.js";
import { npmPlugin } from "./plugins/npm.js";

const packall = {
	name: cliConfig.name,
	ecosystems: [npmPlugin],
	default: npmPlugin.id,
} as const;

/** The root command: `packall`, which bundles from every ecosystem. */
export const bundleCommand = makeBundleCommand(packall);

/**
 * `npmb`: the same command, fixed to npm. `packall` reads a spec with no
 * prefix as npm's too, so it reproduces any `npmb` run from the same arguments.
 */
export const npmbCommand = makeBundleCommand({
	name: "npmb",
	ecosystems: [npmPlugin],
	companion: packall.name,
});

/** Every command the package installs. */
export const bundleCommands = [bundleCommand, npmbCommand] as const;

/** The flags of `packall`, by the key each parsed value is read under. */
export const descriptors = descriptorsFor(packall);

/** Every flag of `packall`, in the order `--help` lists them. */
export const flagDescriptors: ReadonlyArray<FlagDescriptor> = Object.values(descriptors);
