import * as Option from "effect/Option";

import { bundleCommandInput, descriptors, flagDescriptors } from "@packall/cli";
import type { FlagDescriptor } from "@packall/host/cli";
import {
	defaultPlugin,
	namedEcosystem,
	quoteArgument,
	specArguments,
	usedEcosystems,
} from "@packall/host/cli";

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

/**
 * What a control holds, derived from the flag's declared shape.
 */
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
 * Anything a control can hold.
 *
 * The union of every `ControlValueOf` branch. Controls are written once and reused
 * across flags of different shapes, so they speak in this union while the form
 * itself stays precisely typed per field.
 */
export type FlagValue = string | number | boolean | ReadonlyArray<string> | undefined;

/**
 * Every control's value, keyed the way `descriptors` is.
 *
 * Precise per flag because `descriptors` is declared `as const`: `layout` is the
 * four layouts or `undefined`, not `string`.
 */
export type FlagValues = { [K in keyof Descriptors]: ControlValueOf<Descriptors[K]["type"]> };

export type FlagKey = keyof FlagValues;

/** Everything the builder composes into a command. */
export type CommandState = {
	/** Packages typed into the spec input. */
	readonly specs: ReadonlyArray<string>;
	readonly values: FlagValues;
};

/**
 * `Object.entries` widens keys to `string` even on a typed record, and
 * `Object.fromEntries` cannot narrow them back again — the same standard
 * library gap from either side, and the only place in this file a cast is
 * unavoidable. The types are right; the signatures are not. Both directions are
 * contained in this pair so nothing downstream has to repeat either.
 */
const entriesOf = <V>(record: Readonly<Record<FlagKey, V>>): ReadonlyArray<[FlagKey, V]> =>
	// oxlint-disable-next-line typescript/consistent-type-assertions
	Object.entries(record) as ReadonlyArray<[FlagKey, V]>;

const fromEntriesOf = (entries: ReadonlyArray<readonly [FlagKey, unknown]>): FlagValues =>
	// oxlint-disable-next-line typescript/consistent-type-assertions
	Object.fromEntries(entries) as FlagValues;

/**
 * Every flag, paired with the key its value is held under.
 *
 * Exported because the controls, the command and the share link all walk the
 * same list, and three hand-written `Object.entries` are three chances for one
 * of them to widen the key back to `string`.
 */
export const flagEntries = entriesOf<FlagDescriptor>(controls);

/** Keep a detached reader's choice in the form, but the CLI rejects it without its manifest. */
export const commandEntries = (values: FlagValues) =>
	flagEntries.filter(
		([, descriptor]) => descriptor.name !== lockfile.name || isEnabled(descriptor, values),
	);

export function flagForBuild(
	descriptor: FlagDescriptor,
	ecosystem: FlagValues["ecosystem"],
): FlagDescriptor {
	const owner = descriptor.ecosystem;
	if (!owner) return descriptor;
	const name = owner + ":" + descriptor.name;
	const qualified = flagDescriptors.find((flag) => flag.name === name);
	if (!qualified) throw new Error("Unknown plugin flag --" + name);
	const description = qualified.description;
	return owner === (ecosystem ?? bundleCommandInput.default)
		? { ...descriptor, description }
		: { ...descriptor, description, name, alias: undefined };
}

const defaultOf = (descriptor: FlagDescriptor): unknown => {
	const { type } = descriptor;
	if (type._tag === "Choice" || type._tag === "File") return undefined;
	return "default" in type ? type.default : [];
};

/**
 * What every control starts at.
 *
 * Built from the descriptors rather than written out, so it cannot disagree
 * with what the parser would have produced for an empty command line.
 */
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
		argv.push(...argsFor(descriptor, state.values[key], state.values.ecosystem));
	}

	return argv;
};

/**
 * Only values that differ from their default are emitted.
 *
 * Not brevity for its own sake: a line carrying thirty flags at their defaults
 * hides the two that were actually chosen, and the reason to show the command
 * at all is that somebody can read it.
 */
const argsFor = (
	descriptor: FlagDescriptor,
	value: unknown,
	ecosystem: FlagValues["ecosystem"],
): ReadonlyArray<string> => {
	const { name } = flagForBuild(descriptor, ecosystem);
	const flag = `--${name}`;
	const negated = `--no-${name}`;

	if (descriptor.type._tag === "TextList" || descriptor.type._tag === "FileList") {
		if (!Array.isArray(value)) return [];
		// Repeated rather than comma-joined. The flag accepts both, and one
		// occurrence per value is the form that survives every shell intact —
		// PowerShell in particular rewrites an unquoted `a,b`.
		return value.flatMap((item: string) => (item.length === 0 ? [] : [flag, item]));
	}

	if (value === undefined || value === "") return [];
	if (value === defaultOf(descriptor)) return [];

	if (typeof value === "boolean") return value ? [flag] : [negated];

	return [flag, String(value)];
};

/**
 * Every flag that is currently saying something, spelled the way the command
 * line spells it.
 *
 * Built from `argsFor` — the same function that writes the command — so the
 * selection summary in the rail cannot disagree with the line above it. A flag
 * at its default produces no arguments and so appears in neither.
 */
export const setFlags = (
	state: CommandState,
): ReadonlyArray<{ readonly key: FlagKey; readonly label: string }> =>
	commandEntries(state.values).flatMap(([key, descriptor]) => {
		const args = argsFor(descriptor, state.values[key], state.values.ecosystem);

		return args.length === 0 ? [] : [{ key, label: args.map(quoteArgument).join(" ") }];
	});

export const toDisplay = (state: CommandState): string => displayArgv(toArgv(state));

/**
 * The same, for arguments that did not come from the controls.
 *
 * The terminal echoes commands the page asked for, and they have to read
 * identically to the block above it — the two being the same command is the
 * point of showing both.
 */
export const displayArgv = (argv: ReadonlyArray<string>, program = "packall"): string =>
	[program, ...argv.map(quoteArgument)].join(" ");

/**
 * Whether a flag has anything to say right now.
 *
 * `--max-versions` means nothing without `--all-versions`, and a control that
 * silently does nothing is worse than one that is visibly switched off.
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

/**
 * The ids of the ecosystems the command bundles from, as its run decides
 * them, or `undefined` while a `--spec-file` is given: its lines may name any
 * ecosystem, and the form does not read them.
 */
export const ecosystemsOf = (state: CommandState): ReadonlySet<string> | undefined => {
	const { values } = state;
	if (values.specFile.length > 0) return undefined;

	const specs = [...state.specs, ...values.spec].filter((spec) => spec.length > 0);
	const named = specs.map((spec) => namedEcosystem(bundleCommandInput, spec));
	if (values.npmFile) named.push(npm.id);
	if (values.pypiFile) named.push(pypi.id);

	return usedEcosystems(
		bundleCommandInput,
		Option.fromUndefinedOr(values.ecosystem),
		named,
		false,
	);
};

/**
 * Whether a flag acts in a run that bundles from `ecosystems`. A flag one
 * ecosystem owns does nothing in a run without that ecosystem. It stays in the
 * command and the link, where the CLI accepts it.
 */
export const appliesIn = (
	descriptor: FlagDescriptor,
	ecosystems: ReadonlySet<string> | undefined,
): boolean =>
	descriptor.name === "file" ||
	descriptor.name.endsWith(":file") ||
	descriptor.dependsOn?.flag === file.name ||
	descriptor.ecosystem === undefined ||
	ecosystems === undefined ||
	ecosystems.has(descriptor.ecosystem);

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
