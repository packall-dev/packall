import { bundleCommandInput } from "@packall/cli";
import type { Setting } from "@packall/plugin";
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

type Section<Key> = { readonly group: Setting.GroupName; readonly keys: ReadonlyArray<Key> };

/** Flags by group, each group in the place of its first flag. */
export function sectionsOf<Key>(
	entries: ReadonlyArray<readonly [Key, { readonly group: Setting.GroupName }]>,
): ReadonlyArray<Section<Key>> {
	const byGroup = new Map<Setting.GroupName, Array<Key>>();
	for (const [key, { group }] of entries) {
		const keys = byGroup.get(group);
		if (keys === undefined) byGroup.set(group, [key]);
		else keys.push(key);
	}
	return Array.from(byGroup, ([group, keys]) => ({ group, keys }));
}

const pluginOf = (entry: Entry) => {
	const { metadata } = entry.plugin;
	const experimentalSettings = new Set(metadata.experimental.flatMap(({ settings }) => settings));

	const own = [
		...flagEntries.filter(
			([key, descriptor]) =>
				descriptor.ecosystem === entry.id && !Object.hasOwn(entry.descriptors, key),
		),
		...flagEntries.filter(([key]) => Object.hasOwn(entry.descriptors, key)),
	];

	return {
		id: entry.id,
		version: metadata.version,
		description: metadata.description,
		kind: metadata.kind,
		isExperimental: experimental.includes(entry.id),
		/** Its manifest and lockfile readers, then its own flags in the order `--help` lists them. */
		flags: own.map(([key]) => key),
		/** `flags` by group, as Configure lists them. */
		sections: sectionsOf(own),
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
