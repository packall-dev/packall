import type * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import type { Ecosystem, PlatformFilter, Registry } from "@packall/core";
import { prefixedEcosystemId } from "@packall/core";
import type { Config } from "./config.js";
import type {
	ExperimentalDescriptors,
	FlagDescriptors,
	FlagType,
	SharedDescriptors,
} from "./descriptors.js";
import {
	ecosystemDescriptor,
	experimentalDescriptorsFor,
	mergeDescriptors,
	sharedDescriptorsFor,
} from "./descriptors.js";
import type { CommandHelp, EcosystemHelp } from "./help.js";

/**
 * What a flag with a `default` parses to: the value when the default is one,
 * an `Option` when it is `undefined`, and either when its type allows both.
 */
type Defaulted<Default, Value> = [Default] extends [Value]
	? Value
	: [Default] extends [undefined]
		? Option.Option<Value>
		: Value | Option.Option<Value>;

export type FlagValue<Type extends FlagType> = Type extends {
	readonly _tag: "Boolean";
	readonly default: infer Default;
}
	? Defaulted<Default, boolean>
	: Type extends { readonly _tag: "Integer"; readonly default: infer Default }
		? Defaulted<Default, number>
		: Type extends { readonly _tag: "Text"; readonly default: infer Default }
			? Defaulted<Default, string>
			: Type extends { readonly _tag: "File" }
				? Option.Option<string>
				: Type extends { readonly _tag: "TextList" | "FileList" }
					? ReadonlyArray<string>
					: Type extends { readonly _tag: "Choice"; readonly choices: infer Choices }
						? Option.Option<
								Choices extends ReadonlyArray<infer Choice> ? Choice : never
							>
						: string;

export type FlagValues<Descriptors extends FlagDescriptors> = {
	readonly [Key in keyof Descriptors]: FlagValue<Descriptors[Key]["type"]>;
};

export type PluginRun = {
	/** The flags every ecosystem reads, and the values of the ones each owns. */
	readonly config: Config;
	/** `--platform`, parsed once for every ecosystem. */
	readonly platforms: PlatformFilter;
	/**
	 * What `--file`, and then the lockfile that pins it, said that only this
	 * ecosystem reads, as its `readInputFile` gave each in `settings`. Absent
	 * for an ecosystem that did not read the file, and before the file is read.
	 */
	readonly fileSettings?: ReadonlyArray<unknown> | undefined;
};

export type BackendRun = PluginRun & {
	/**
	 * The `--registry` values that are this ecosystem's, in the order given,
	 * each with its ecosystem prefix removed. The plugin reads the rest as its
	 * ecosystem writes a registry.
	 */
	readonly registries: ReadonlyArray<string>;
};

/** A run as `definePlugin` hands it on, with the plugin's own flags typed. */
export type OwnRun<Descriptors extends FlagDescriptors, Run extends PluginRun = PluginRun> = Run & {
	readonly flags: FlagValues<Descriptors>;
};

/** One ecosystem's registry backend for a run, and what was learned while configuring it. */
export type RegistryBackend = {
	readonly layer: Layer.Layer<Registry>;
	/**
	 * Configuration that was read and could not be honoured. Printed before
	 * any work starts, so a run that fails at the preflight has still said it.
	 */
	readonly warnings: ReadonlyArray<string>;
	/**
	 * What the run chose that the ecosystem wants said, such as the
	 * interpreters it resolves for. Printed before any work starts, under the
	 * warnings, and not under `--quiet` or `--json`.
	 */
	readonly notes?: ReadonlyArray<string> | undefined;
};

/**
 * Everything one ecosystem brings to a command.
 *
 * `Requirements` are the services `backend` needs from the host, such as the
 * one that discovers the ecosystem's configuration files. A command built from
 * the plugin requires them too.
 */
export type EcosystemPlugin<
	Descriptors extends FlagDescriptors = FlagDescriptors,
	Requirements = never,
> = {
	/** The ecosystem's id: the `--ecosystem` value and the prefix of a spec. */
	readonly id: string;
	/** The flags only this ecosystem reads. Each names `id` as its `ecosystem`. */
	readonly descriptors: Descriptors;
	/**
	 * What a command says about the ecosystem where its text names one: the
	 * description and the examples in `--help`, and the files `--file`,
	 * `--prod` and `--lockfile` say they read.
	 */
	readonly help: EcosystemHelp;
	/**
	 * Whether a `--platform` value the shared vocabulary has no word for is a
	 * platform this ecosystem names in its own, such as a wheel tag. The run
	 * hands such a value to every ecosystem in `PlatformFilter`'s `raw`, and
	 * refuses one no plugin of the command reads. `value` arrives trimmed and
	 * lowercased. `help.platformTag` gives an example of one. Absent, the
	 * ecosystem reads none.
	 */
	readonly readsPlatform?: ((value: string) => boolean) | undefined;
	/** The ecosystem's rules, with the options this run's flags give them. */
	readonly ecosystem: (run: PluginRun) => Ecosystem;
	/** How long the registry's preflight check may take under `--timeout`. */
	readonly preflightTimeoutMs: (requestTimeoutMs: number) => number;
	/**
	 * Discovers the ecosystem's configuration and builds its registry backend.
	 * A run calls it only when it bundles a package of this ecosystem, or when
	 * this is the default and the run reads a lockfile or names no spec. Fails
	 * when a `--registry` value is not one the ecosystem can read.
	 */
	readonly backend: (run: BackendRun) => Effect.Effect<RegistryBackend, Error, Requirements>;
};

/**
 * Builds a plugin whose `ecosystem` and `backend` receive its own flags typed
 * from `descriptors`.
 */
export const definePlugin = <const Descriptors extends FlagDescriptors, Requirements = never>(
	plugin: Pick<
		EcosystemPlugin<Descriptors>,
		"id" | "descriptors" | "help" | "readsPlatform" | "preflightTimeoutMs"
	> & {
		readonly ecosystem: (run: OwnRun<Descriptors>) => Ecosystem;
		readonly backend: (
			run: OwnRun<Descriptors, BackendRun>,
		) => Effect.Effect<RegistryBackend, Error, Requirements>;
	},
): EcosystemPlugin<Descriptors, Requirements> => {
	const own = <Run extends PluginRun>(run: Run): OwnRun<Descriptors, Run> => ({
		...run,
		// oxlint-disable-next-line typescript/consistent-type-assertions -- The command parses these values with flags built from `descriptors`, so they have the types it maps to. Without the cast every plugin would narrow each of its flags by hand.
		flags: run.config.ecosystemFlags as FlagValues<Descriptors>,
	});

	return {
		id: plugin.id,
		descriptors: plugin.descriptors,
		help: plugin.help,
		readsPlatform: plugin.readsPlatform,
		preflightTimeoutMs: plugin.preflightTimeoutMs,
		ecosystem: (run) => plugin.ecosystem(own(run)),
		backend: (run) => plugin.backend(own(run)),
	};
};

type Plugin<Requirements> = EcosystemPlugin<FlagDescriptors, Requirements>;

/**
 * What a command is built from: its name and the ecosystems it bundles from.
 *
 * With `default`, the command takes `--ecosystem` and bundles from every
 * plugin in one run, and a spec that names no ecosystem belongs to `default`.
 * Without it the command is fixed to its one plugin: it has no `--ecosystem`
 * flag, and a spec whose prefix names another ecosystem fails the run.
 */
export type BundleCommandInput<Requirements = never> =
	| {
			/** The name as it is typed, and as every printed command repeats it. */
			readonly name: string;
			/**
			 * The name of a second command that reproduces any run of this
			 * one, as `packall` does for `npmb`. It must take `--ecosystem`
			 * and have every plugin this command has. When a dry run can
			 * offer a portable command, it prints one under this name too,
			 * with the run's ecosystem named.
			 */
			readonly companion?: string | undefined;
			/**
			 * Whether the command's one ecosystem is experimental. Running the
			 * command opts in to it: each run says the ecosystem is
			 * experimental, and the companion's command enables it.
			 */
			readonly experimental?: boolean | undefined;
			readonly ecosystems: readonly [Plugin<Requirements>];
			readonly default?: undefined;
	  }
	| {
			readonly name: string;
			readonly companion?: string | undefined;
			/**
			 * The ids of the ecosystems a run bundles from only when
			 * `--experimental` names them. Graduating one removes it here.
			 */
			readonly experimental?: ReadonlyArray<string> | undefined;
			readonly ecosystems: readonly [
				Plugin<Requirements>,
				...ReadonlyArray<Plugin<Requirements>>,
			];
			/** The id of the plugin a spec with no prefix belongs to. */
			readonly default: string;
	  };

/** The host services the plugins of `Input` need between them. */
export type RequirementsOf<Input extends BundleCommandInput<unknown>> =
	Input["ecosystems"][number] extends EcosystemPlugin<FlagDescriptors, infer Requirements>
		? Requirements
		: never;

type UnionToIntersection<Union> = (
	Union extends unknown ? (member: Union) => void : never
) extends (member: infer Intersection) => void
	? Intersection
	: never;

export type CommandDescriptors<Input extends BundleCommandInput<unknown>> = (Input extends {
	readonly default: string;
}
	? { readonly ecosystem: ReturnType<typeof ecosystemDescriptor> } & ExperimentalDescriptors
	: unknown) &
	SharedDescriptors &
	UnionToIntersection<Input["ecosystems"][number]["descriptors"]>;

export const ownedDescriptors = (input: BundleCommandInput<unknown>): FlagDescriptors => {
	const owned: Record<string, FlagDescriptors[string]> = {};
	for (const plugin of input.ecosystems) Object.assign(owned, plugin.descriptors);
	return owned;
};

/**
 * The flag surface of the command `input` builds, in the order `--help` lists
 * it: `--ecosystem` when the command takes one, the shared flags, the
 * experimental ones when it takes `--ecosystem`, and each plugin's own.
 *
 * Throws when `default` names no plugin, or when two flags share a name.
 */
export const descriptorsFor = <const Input extends BundleCommandInput<unknown>>(
	input: Input,
): CommandDescriptors<Input> => {
	const ids = input.ecosystems.map((plugin) => plugin.id);
	if (input.default !== undefined && !ids.includes(input.default)) {
		throw new Error(`${input.name} has no ecosystem "${input.default}" to default to`);
	}

	// One plugin at a time, so a flag two plugins both declare meets the
	// first one's and is refused.
	const help = helpOf(input);
	const shared = sharedDescriptorsFor(help);
	let merged: FlagDescriptors =
		input.default === undefined
			? shared
			: {
					ecosystem: ecosystemDescriptor(ids, help),
					...shared,
					...experimentalDescriptorsFor(gatedEcosystems(input)),
				};
	for (const plugin of input.ecosystems) merged = mergeDescriptors(merged, plugin.descriptors);

	// oxlint-disable-next-line typescript/consistent-type-assertions -- The plugins are a list of any length, which no type follows through the merge. Without the cast a caller loses each flag's own type.
	return merged as CommandDescriptors<Input>;
};

/**
 * The ecosystems a run of `input` bundles from only when `--experimental`
 * names them. None for a fixed command, which has no `--experimental`.
 */
export const gatedEcosystems = (input: BundleCommandInput<unknown>): ReadonlyArray<string> =>
	input.default === undefined ? [] : (input.experimental ?? []);

/**
 * The ecosystems a run of `input` was opted in to by running the command: a
 * fixed command's own when it is experimental, and none for any other.
 */
export const invokedExperimental = (input: BundleCommandInput<unknown>): ReadonlyArray<string> =>
	input.default === undefined && input.experimental === true ? [input.ecosystems[0].id] : [];

/** The plugin a spec with no prefix belongs to: `--ecosystem`, or the command's default. */
export const defaultPlugin = <Requirements>(
	input: BundleCommandInput<Requirements>,
	chosen: Option.Option<string>,
): Plugin<Requirements> => {
	const [first] = input.ecosystems;
	const id = Option.getOrElse(chosen, () => input.default);

	return input.ecosystems.find((plugin) => plugin.id === id) ?? first;
};

/** The id of the ecosystem of `input` that a spec as written names with its prefix. */
export const namedEcosystem = (
	input: BundleCommandInput<unknown>,
	spec: string,
): string | undefined =>
	prefixedEcosystemId(spec, (id) => input.ecosystems.some((plugin) => plugin.id === id));

/**
 * The ids of the ecosystems a run of `input` bundles from. `specEcosystems`
 * holds the ecosystem each spec names, or `undefined` for one that belongs to
 * the default, which `chosen` (`--ecosystem`) picks. The default is used too
 * when the run reads a lockfile, or when it has no spec.
 */
export const usedEcosystems = (
	input: BundleCommandInput<unknown>,
	chosen: Option.Option<string>,
	specEcosystems: Iterable<string | undefined>,
	readsLockfile: boolean,
): ReadonlySet<string> => {
	const fallback = defaultPlugin(input, chosen).id;
	const used = new Set(Array.from(specEcosystems, (id) => id ?? fallback));
	if (readsLockfile || used.size === 0) used.add(fallback);

	return used;
};

/**
 * What the text of the command `input` builds says about its ecosystems: the
 * command's default first, then the others in the order given.
 */
export const helpOf = (input: BundleCommandInput<unknown>): CommandHelp => {
	const fallback = defaultPlugin(input, Option.none());

	return [fallback, ...input.ecosystems.filter((plugin) => plugin !== fallback)];
};
