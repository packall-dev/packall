import * as Option from "effect/Option";

import { bundleCommandInput, descriptors, flagDescriptors } from "@packall/cli";
import type { FlagDescriptor } from "@packall/host/cli";
import { defaultPlugin, quoteArgument, specArguments } from "@packall/host/cli";

const [npm, pypi] = bundleCommandInput.ecosystems;
function inherited<Tag extends "Boolean" | "Integer">(
	descriptor: FlagDescriptor & { type: { _tag: Tag } },
) {
	return { ...descriptor, type: { _tag: descriptor.type._tag, default: undefined } };
}

// Keep attachments with their reader when -e changes. The flat spellings
// follow the default ecosystem, so each reader needs its own form fields.
const { file, lockfile, ...common } = descriptors;
const controls = {
	...common,
	// A file can supply these defaults. Keep explicit overrides even when
	// they match what the CLI would use without configuration.
	prod: inherited(common.prod),
	registryFallback: inherited(common.registryFallback),
	optional: inherited(common.optional),
	peer: inherited(common.peer),
	rewriteTarballHost: inherited(common.rewriteTarballHost),
	sdist: inherited(common.sdist),
	retries: inherited(common.retries),
	timeout: inherited(common.timeout),
	npmFile: { ...file, ecosystem: npm.id },
	npmLockfile: { ...lockfile, ecosystem: npm.id, dependsOn: { flag: file.name } },
	pypiFile: { ...file, ecosystem: pypi.id },
	pypiLockfile: { ...lockfile, ecosystem: pypi.id, dependsOn: { flag: file.name } },
	config: { ...common.config, type: { _tag: "File", mustExist: true } },
} as const;
type Descriptors = typeof controls;

type ControlValueOf<T> = T extends { readonly _tag: "Boolean"; readonly default: infer D }
	? D extends boolean
		? boolean
		: boolean | undefined
	: T extends { readonly _tag: "Integer"; readonly default: infer D }
		? D extends number
			? number
			: number | undefined
		: T extends { readonly _tag: "Text"; readonly default: infer D }
			? D extends string
				? string
				: string | undefined
			: T extends { readonly _tag: "TextList" | "FileList" }
				? ReadonlyArray<string>
				: T extends { readonly _tag: "Choice"; readonly choices: infer C }
					? (C extends ReadonlyArray<infer U> ? U : never) | undefined
					: T extends { readonly _tag: "Directory" }
						? string
						: T extends { readonly _tag: "File" }
							? string | undefined
							: never;

/**
 * The union of every `ControlValueOf` branch, for controls that are reused across flags of
 * different shapes.
 */
export type FlagValue = string | number | boolean | ReadonlyArray<string> | undefined;

/**
 * Precise per flag, because `descriptors` is `as const`: `layout` is the four layouts or
 * `undefined`, not `string`.
 */
export type FlagValues = { [K in keyof Descriptors]: ControlValueOf<Descriptors[K]["type"]> };

export type FlagKey = keyof FlagValues;

export type CommandState = {
	readonly specs: ReadonlyArray<string>;
	readonly values: FlagValues;
};

/**
 * `Object.entries` widens keys to `string` and `Object.fromEntries` cannot narrow them back. This
 * pair holds the casts for the whole file.
 */
const entriesOf = <V>(record: Readonly<Record<FlagKey, V>>): ReadonlyArray<[FlagKey, V]> =>
	// oxlint-disable-next-line typescript/consistent-type-assertions
	Object.entries(record) as ReadonlyArray<[FlagKey, V]>;

const fromEntriesOf = (entries: ReadonlyArray<readonly [FlagKey, unknown]>): FlagValues =>
	// oxlint-disable-next-line typescript/consistent-type-assertions
	Object.fromEntries(entries) as FlagValues;

/** Shared by the controls, the command and the share link. */
export const flagEntries = entriesOf<FlagDescriptor>(controls);

/** Keep a detached reader's choice in the form, but the CLI rejects it without its manifest. */
export const commandEntries = (values: FlagValues) =>
	flagEntries.filter(
		([, descriptor]) => descriptor.name !== lockfile.name || isEnabled(descriptor, values),
	);

/**
 * A plugin's flag under its qualified name, which means the same whichever
 * ecosystem is the default, so a command or link copied in part keeps its
 * meaning.
 */
export function flagForBuild(descriptor: FlagDescriptor): FlagDescriptor {
	const owner = descriptor.ecosystem;
	if (!owner) return descriptor;
	const name = owner + ":" + descriptor.name;
	const qualified = flagDescriptors.find((flag) => flag.name === name);
	if (!qualified) throw new Error("Unknown plugin flag --" + name);
	return { ...descriptor, description: qualified.description, name, alias: undefined };
}

const defaultOf = (descriptor: FlagDescriptor): unknown => {
	const { type } = descriptor;
	if (type._tag === "Choice" || type._tag === "File") return undefined;
	return "default" in type ? type.default : [];
};

/** Built from the descriptors, so it matches what the parser gives an empty command line. */
export const defaultValues: FlagValues = fromEntriesOf(
	flagEntries.map(([key, descriptor]) => [key, defaultOf(descriptor)] as const),
);

/**
 * The arguments a shell would hand the parser.
 *
 * Run sends `toDisplay` through the tab's Bash interpreter, which must
 * reconstruct this array before invoking the command.
 */
export const toArgv = (state: CommandState): ReadonlyArray<string> => {
	const argv = specArguments(state.specs.filter((spec) => spec.length > 0));

	for (const [key, descriptor] of commandEntries(state.values)) {
		argv.push(...argsFor(descriptor, state.values[key]));
	}

	return argv;
};

/** Leaves out values at their default, so the line shows only what was chosen. */
const argsFor = (descriptor: FlagDescriptor, value: unknown): ReadonlyArray<string> => {
	const { name } = flagForBuild(descriptor);
	const flag = `--${name}`;
	const negated = `--no-${name}`;

	if (descriptor.type._tag === "TextList" || descriptor.type._tag === "FileList") {
		if (!Array.isArray(value)) return [];
		// Repeated rather than comma-joined, because PowerShell rewrites an unquoted `a,b`.
		return value.flatMap((item: string) => (item.length === 0 ? [] : [flag, item]));
	}

	if (value === undefined || value === "") return [];
	if (value === defaultOf(descriptor)) return [];

	if (typeof value === "boolean") return value ? [flag] : [negated];

	return [flag, String(value)];
};

/** Every flag that differs from its default, spelled as the command line spells it. */
export const setFlags = (
	state: CommandState,
): ReadonlyArray<{ readonly key: FlagKey; readonly label: string }> =>
	commandEntries(state.values).flatMap(([key, descriptor]) => {
		const args = argsFor(descriptor, state.values[key]);

		return args.length === 0 ? [] : [{ key, label: args.map(quoteArgument).join(" ") }];
	});

export const toDisplay = (state: CommandState): string => displayArgv(toArgv(state));

/**
 * For arguments that did not come from the controls, so the terminal echoes a command exactly as
 * the block above shows it.
 */
export const displayArgv = (argv: ReadonlyArray<string>, program = "packall"): string =>
	[program, ...argv.map(quoteArgument)].join(" ");

/**
 * `--max-versions` means nothing without `--all-versions`, so its control is switched off until
 * that is set.
 */
export const isEnabled = (descriptor: FlagDescriptor, values: FlagValues): boolean => {
	const dependency = descriptor.dependsOn;
	if (dependency === undefined) return true;
	if (dependency.flag === file.name) {
		if (descriptor.ecosystem === npm.id) return Boolean(values.npmFile);
		if (descriptor.ecosystem === pypi.id) return Boolean(values.pypiFile);
		return Boolean(
			values.npmFile || values.pypiFile || values.printConfig || values.saveConfig,
		);
	}

	const controller = flagEntries.find(([, other]) => other.name === dependency.flag);
	if (controller === undefined) return true;

	const current = values[controller[0]];
	return dependency.value === undefined ? isPresent(current) : current === dependency.value;
};

export const lockfileModesOf = (ecosystem: string | undefined): ReadonlyArray<string> => [
	"detect",
	"off",
	...defaultPlugin<unknown>(bundleCommandInput, Option.fromUndefinedOr(ecosystem)).help
		.lockfileFormats,
];

const isPresent = (value: unknown): boolean => {
	if (value === undefined || value === "") return false;
	if (Array.isArray(value)) return value.length > 0;
	return value !== false;
};
