import type { FlagDescriptor } from "@packall/cli-core";
import { cliConfig, descriptorsFor, makeBundleCommand } from "@packall/cli-core";
import { npmPlugin } from "@packall/npm/command";
import { pypiPlugin } from "@packall/pypi/command";

/**
 * What `packall` is built from: npm's and PyPI's plugins, with npm the
 * ecosystem of a spec that names none. PyPI is experimental.
 */
export const bundleCommandInput = {
	name: cliConfig.name,
	ecosystems: [npmPlugin, pypiPlugin],
	default: npmPlugin.id,
	experimental: [pypiPlugin.id],
} as const;

export const bundleCommand = makeBundleCommand(bundleCommandInput);

/** The flags of `packall`, by the key each parsed value is read under. */
export const descriptors = descriptorsFor(bundleCommandInput);

/** Every flag of `packall`, in the order `--help` lists them. */
export const flagDescriptors: ReadonlyArray<FlagDescriptor> = Object.values(descriptors);
