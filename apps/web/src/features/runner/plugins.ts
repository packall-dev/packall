import { bundleCommandInput } from "@packall/cli";
import type { FlagKey } from "./command";
import { flagEntries } from "./command";

type Entry = (typeof bundleCommandInput.ecosystems)[number];
type HarnessKey = Entry["plugin"]["metadata"]["harness"][number];

/** The core flag that sets each shared run option a plugin can read. */
const flagByHarness = {
	prod: "prod",
	platforms: "platform",
	requestTimeoutMs: "timeout",
	retries: "retries",
	registryFallback: "registryFallback",
} as const satisfies Record<HarnessKey, FlagKey>;

const experimental: ReadonlyArray<string> = bundleCommandInput.experimental;

const pluginOf = (entry: Entry) => {
	const { metadata } = entry.plugin;
	const experimentalSettings = new Set(metadata.experimental.flatMap(({ settings }) => settings));

	return {
		id: entry.id,
		version: metadata.version,
		description: metadata.description,
		kind: metadata.kind,
		isExperimental: experimental.includes(entry.id),
		/** Its manifest and lockfile readers, then its own flags in the order `--help` lists them. */
		flags: [
			...flagEntries.flatMap(([key, descriptor]) =>
				descriptor.ecosystem === entry.id && !Object.hasOwn(entry.descriptors, key)
					? key
					: [],
			),
			...flagEntries.flatMap(([key]) => (Object.hasOwn(entry.descriptors, key) ? key : [])),
		],
		experimentalFlags: flagEntries.flatMap(([key]) =>
			Object.hasOwn(entry.descriptors, key) && experimentalSettings.has(key) ? key : [],
		),
		/** The shared run options it reads, and `--registry` when that sets its registries. */
		coreFlags: [
			...(entry.registrySetting === undefined ? [] : ["registry" as const]),
			...metadata.harness.map((key) => flagByHarness[key]),
		],
	};
};

export type RunnerPlugin = ReturnType<typeof pluginOf>;

/** Every registered plugin, in registration order. */
export const runnerPlugins: ReadonlyArray<RunnerPlugin> =
	bundleCommandInput.ecosystems.map(pluginOf);

const pluginFlags = new Set(runnerPlugins.flatMap((plugin) => plugin.flags));

/** The flags no plugin owns, which every run reads. */
export const coreEntries = flagEntries.filter(([key]) => !pluginFlags.has(key));
