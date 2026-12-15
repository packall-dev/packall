import type { FlagDescriptor } from "@packall/host/cli";
import { descriptorsFor, flagsOf, makeBundleCommand } from "@packall/host/cli";
import { npmPlugin } from "@packall/npm/command";
import { pypiPlugin } from "@packall/pypi/command";
import manifest from "../package.json" with { type: "json" };

/**
 * What `packall` is built from: npm's and PyPI's plugins, with npm the
 * ecosystem of a spec that names none. PyPI is experimental.
 */
export const bundleCommandInput = {
	toolVersion: manifest.version,
	schemaUri: `https://packall.vercel.app/schemas/${manifest.version}/config.json`,
	name: "packall",
	ecosystems: [npmPlugin, pypiPlugin],
	default: npmPlugin.id,
	experimental: [pypiPlugin.id],
} as const;

export const bundleCommand = makeBundleCommand(bundleCommandInput);

/** Typed controls for the browser builder. See `flagDescriptors` for the CLI spellings. */
export const descriptors = descriptorsFor(bundleCommandInput);

/** Every flag of `packall`, in the order `--help` lists them. */
export const flagDescriptors: ReadonlyArray<FlagDescriptor> = flagsOf(bundleCommand);
