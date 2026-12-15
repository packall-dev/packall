import * as Option from "effect/Option";

import { bundleCommandInput, descriptors } from "@packall/cli";
import type { FlagDescriptor } from "@packall/cli-core";
import {
	defaultPlugin,
	namedEcosystem,
	quoteArgument,
	specArgument,
	usedEcosystems,
} from "@packall/cli-core";

type Descriptors = typeof descriptors;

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
export const flagEntries = entriesOf<FlagDescriptor>(descriptors);

const defaultOf = (descriptor: FlagDescriptor): unknown => {
	const { type } = descriptor;
	if (type._tag === "TextList" || type._tag === "FileList") return [];
	if (type._tag === "Choice" || type._tag === "File") return undefined;
	return type.default;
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
	const argv: Array<string> = state.specs.flatMap((spec) =>
		spec.length > 0 ? specArgument(spec) : [],
	);

	for (const [key, descriptor] of flagEntries) {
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
	const owner = descriptor.ecosystem;
	const name =
		owner && owner !== (ecosystem ?? bundleCommandInput.default)
			? owner + ":" + descriptor.name
			: descriptor.name;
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
	flagEntries.flatMap(([key, descriptor]) => {
		const args = argsFor(descriptor, state.values[key], state.values.ecosystem);

		return args.length === 0 ? [] : [{ key, label: args.join(" ") }];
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
	// `--file` holds specs of the default ecosystem, or its lockfile.
	if (isPresent(values.file)) named.push(undefined);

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
	descriptor.ecosystem === undefined ||
	ecosystems === undefined ||
	ecosystems.has(descriptor.ecosystem);

/** The `--lockfile` modes the ecosystem `--file` belongs to reads. */
export const lockfileModesOf = (values: FlagValues): ReadonlyArray<string> => [
	"detect",
	"off",
	...defaultPlugin<unknown>(bundleCommandInput, Option.fromUndefinedOr(values.ecosystem)).help
		.lockfileFormats,
];

const isPresent = (value: unknown): boolean => {
	if (value === undefined || value === "") return false;
	if (Array.isArray(value)) return value.length > 0;
	return value !== false;
};
