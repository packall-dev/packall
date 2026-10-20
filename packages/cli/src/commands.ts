import type { FlagDescriptor } from "@packall/cli-core";
import { cliConfig, descriptorsFor, makeBundleCommand } from "@packall/cli-core";
import { npmPlugin } from "@packall/npm/command";
import { pypiPlugin } from "@packall/pypi/command";

const packall = {
	name: cliConfig.name,
	ecosystems: [npmPlugin, pypiPlugin],
	default: npmPlugin.id,
} as const;

/** The root command: `packall`, which bundles from every ecosystem. */
export const bundleCommand = makeBundleCommand(packall);

/** The flags of `packall`, by the key each parsed value is read under. */
export const descriptors = descriptorsFor(packall);

/** Every flag of `packall`, in the order `--help` lists them. */
export const flagDescriptors: ReadonlyArray<FlagDescriptor> = Object.values(descriptors);
