import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";

import type { LockedTree, Registry, Ecosystem } from "@packall/core";
import { prefixedEcosystemId } from "@packall/core";
import type { Plugin as SDK, RunInputs, HarnessOptions } from "@packall/plugin";
import { Setting } from "@packall/plugin";
import { prepareEngine } from "../execution.js";
import { projectRunInputs } from "../run-inputs.js";
import type {
	ExperimentalDescriptors,
	FlagDescriptors,
	FlagType,
	SharedDescriptors,
} from "./descriptors.js";
import {
	configDescriptors,
	policyDescriptor,
	ecosystemDescriptor,
	experimentalDescriptorsFor,
	mergeDescriptors,
	sharedDescriptorsFor,
} from "./descriptors.js";
import type { CommandHelp, EcosystemHelp } from "./help.js";
import { InputError } from "./input/input-error.js";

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
				: Type extends { readonly _tag: "IntegerList" }
					? ReadonlyArray<number>
					: Type extends { readonly _tag: "BooleanList" }
						? ReadonlyArray<boolean>
						: Type extends { readonly _tag: "TextList" | "FileList" }
							? ReadonlyArray<string>
							: Type extends {
										readonly _tag: "Choice";
										readonly choices: infer Choices;
								  }
								? Option.Option<
										Choices extends ReadonlyArray<infer Choice> ? Choice : never
									>
								: string;

export type FlagValues<Descriptors extends FlagDescriptors> = {
	readonly [Key in keyof Descriptors]: FlagValue<Descriptors[Key]["type"]>;
};

type Preparation = {
	readonly primary: string;
	readonly harness: HarnessOptions;
	readonly options: Readonly<Record<string, unknown>>;
	readonly lockfile?: LockedTree | undefined;
	readonly fileSettings?: readonly unknown[] | undefined;
};

type Prepared<R> = {
	readonly rules: Ecosystem;
	readonly settings: Readonly<Record<string, unknown>>;
	readonly lockfile: LockedTree | undefined;
	readonly registry: Effect.Effect<Registry.Service, Error, R | Scope.Scope>;
	readonly warnings: readonly string[];
	readonly notes: readonly string[];
};

/** @since next */
export type EcosystemPlugin<D extends FlagDescriptors = FlagDescriptors, R = never> = {
	readonly id: string;
	readonly aliases?: readonly string[] | undefined;
	readonly plugin: SDK.Any;
	readonly descriptors: D;
	readonly help: EcosystemHelp;
	/** A public string list that accepts repeated `--registry` values without resolving paths. */
	readonly registrySetting?: string | undefined;
	/** A factual notice retained in verbose JSON receipts for approved experimental content. */
	readonly verboseReceiptNotice?: string;
	/** Explain invalid non-secret list flags in the command’s own vocabulary. */
	readonly listErrors?: Readonly<
		Record<string, (values: readonly string[]) => InputError | undefined>
	>;
	readonly readsPlatform?: ((value: string) => boolean) | undefined;
	readonly preflightTimeoutMs: (requestTimeoutMs: number) => number;
	readonly prepare: (request: Preparation) => Effect.Effect<Prepared<R>, InputError>;
};

// Engine warnings and static help use the flat setting name. Only rewrite
// known plugin flags, leaving shared flags and already qualified names alone.
export function settingHint(
	entry: {
		readonly id: string;
		readonly plugin: Pick<SDK.Any, "metadata">;
		readonly registrySetting?: string | undefined;
	},
	primary: string,
	text: string,
) {
	if (entry.id === primary) return text;
	return text.replace(
		/(^|\s)--([a-z][a-z0-9-]*)(?=$|[\s.,)])/g,
		(match, space: string, name: string) => {
			for (const option of entry.plugin.metadata.options) {
				if (option.name === entry.registrySetting) continue;
				if (name === option.option) return `${space}--${entry.id}:${name}`;
				const type =
					option.hint.type === "array" ? option.hint.items.type : option.hint.type;
				if (type === "boolean" && name === "no-" + option.option)
					return `${space}--no-${entry.id}:${option.option}`;
			}
			return match;
		},
	);
}

/**
 * Attach terminal help and diagnostics to an engine. The registration id
 * determines the CLI namespace even when the engine has a different name.
 * Throws a `TypeError` when a descriptor names a group that
 * `Setting.validateGroup` refuses.
 * @since next
 */
export function definePlugin<const D extends FlagDescriptors, S extends Setting.Fields, R>(
	input: Omit<EcosystemPlugin<D>, "prepare" | "plugin" | "registrySetting"> & {
		readonly plugin: Pick<SDK.Any, "metadata"> & { readonly settings: S } & SDK.Engine<
				RunInputs<S>,
				R | Scope.Scope
			>;
		/** Must name a non-secret string list without path resolution. */
		readonly registrySetting?: keyof S & string;
		readonly describe?: (
			inputs: RunInputs<S>,
			files: readonly unknown[],
			flag: (option: string) => string,
		) => { warnings: readonly string[]; notes?: readonly string[] };
	},
): EcosystemPlugin<D, R> {
	const { plugin, id, describe } = input;
	for (const descriptor of Object.values(input.descriptors))
		Setting.validateGroup(descriptor.group);
	return {
		...input,
		prepare: ({ primary, harness, options, lockfile, fileSettings }) =>
			Effect.gen(function* () {
				const inputs = yield* projectRunInputs<S>({
					registration: id,
					settings: plugin.settings,
					harness,
					options,
				});
				const engine = yield* prepareEngine<R | Scope.Scope, S>(
					id,
					plugin,
					inputs,
					lockfile,
					fileSettings,
				);
				const details = describe?.(inputs, fileSettings ?? [], (option) =>
					id === primary ? "--" + option : "--" + id + ":" + option,
				);
				return {
					rules: engine.rules,
					lockfile: engine.lockfile,
					settings: inputs.settings,
					registry: Effect.suspend(() => engine.plugin.registry(inputs)),
					warnings: [
						...new Set(
							[...engine.warnings, ...(details?.warnings ?? [])].map((message) =>
								settingHint(input, primary, message),
							),
						),
					],
					notes: details?.notes ?? [],
				};
			}).pipe(Effect.mapError(() => new InputError(`Invalid inputs for ${id}`))),
	};
}

type Plugin<Requirements> = EcosystemPlugin<FlagDescriptors, Requirements>;

/**
 * What a command is built from: its name and the ecosystems it bundles from.
 *
 * With `default`, the command takes `--ecosystem` and bundles from every
 * plugin in one run, and a spec that names no ecosystem belongs to `default`.
 * Without it the command is fixed to its one plugin: it has no `--ecosystem`
 * flag, and a spec whose prefix names another ecosystem fails the run.
 */
export type BundleCommandInput<Requirements = never> = {
	readonly toolVersion: string;
	/** Default `$schema` for new files. A relative URI resolves beside the saved file.
	 * @since next
	 */
	readonly schemaUri?: string | undefined;
} & (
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
			 * Registration IDs or aliases subject to the configured experimental policy.
			 * The command rejects unknown names when it is built.
			 */
			readonly experimental?: ReadonlyArray<string> | undefined;
			readonly ecosystems: readonly [
				Plugin<Requirements>,
				...ReadonlyArray<Plugin<Requirements>>,
			];
			/** The id of the plugin a spec with no prefix belongs to. */
			readonly default: string;
	  }
);

/** The host services the plugins of `Input` need between them. */
export type RequirementsOf<Input extends BundleCommandInput<unknown>> = Exclude<
	Effect.Services<Effect.Success<ReturnType<Input["ecosystems"][number]["prepare"]>>["registry"]>,
	Scope.Scope
>;

type UnionToIntersection<Union> = (
	Union extends unknown ? (member: Union) => void : never
) extends (member: infer Intersection) => void
	? Intersection
	: never;

export type CommandDescriptors<Input extends BundleCommandInput<unknown>> = (Input extends {
	readonly default: string;
}
	? {
			readonly ecosystem: ReturnType<typeof ecosystemDescriptor>;
			readonly experimentalPolicy: typeof policyDescriptor;
		} & ExperimentalDescriptors
	: unknown) &
	SharedDescriptors &
	typeof configDescriptors &
	UnionToIntersection<Input["ecosystems"][number]["descriptors"]>;

/**
 * Typed controls for the browser form. Keys identify controls across ecosystems.
 * Use `flagsOf(command)` for the CLI spellings, including qualified plugin flags.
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
	const shared = { ...configDescriptors, ...sharedDescriptorsFor(help) };
	let merged: FlagDescriptors =
		input.default === undefined
			? shared
			: {
					ecosystem: ecosystemDescriptor(ids, help),
					...shared,
					...experimentalDescriptorsFor(experimentalCatalog(input).features),
					experimentalPolicy: policyDescriptor,
				};
	for (const plugin of input.ecosystems) merged = mergeDescriptors(merged, plugin.descriptors);

	// oxlint-disable-next-line typescript/consistent-type-assertions -- The plugins are a list of any length, which no type follows through the merge. Without the cast a caller loses each flag's own type.
	return merged as CommandDescriptors<Input>;
};

/**
 * Registration gates and setting or capability gates share an approval
 * vocabulary. Only a registration gate makes the whole plugin experimental.
 */
export function experimentalCatalog(input: BundleCommandInput<unknown>) {
	const gated = new Set<string>();
	const names = input.default === undefined ? [] : (input.experimental ?? []);
	for (const name of names) {
		const entry = pluginNamed(input, name);
		if (!entry) throw new TypeError(`Unknown experimental registration "${name}"`);
		gated.add(entry.id);
	}
	const features = input.ecosystems.flatMap(({ id, plugin }) =>
		plugin.metadata.experimental.map((feature) => id + ":" + feature.id),
	);
	return { gated: [...gated], features: [...gated, ...features] };
}

function pluginNamed<R>(input: BundleCommandInput<R>, name: string) {
	return input.ecosystems.find((entry) => entry.id === name || entry.aliases?.includes(name));
}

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

	return id === undefined ? first : (pluginNamed(input, id) ?? first);
};

/** The id of the ecosystem of `input` that a spec as written names with its prefix. */
export const namedEcosystem = (
	input: BundleCommandInput<unknown>,
	spec: string,
): string | undefined => {
	const prefix = prefixedEcosystemId(spec, () => true);
	return prefix === undefined ? undefined : pluginNamed(input, prefix)?.id;
};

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
	const used = new Set(
		Array.from(specEcosystems, (id) =>
			id === undefined ? fallback : (pluginNamed(input, id)?.id ?? id),
		),
	);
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
