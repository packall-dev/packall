/**
 * A command, as a link.
 *
 * The same relationship the command block has with the controls, one step
 * further out: the URL mirrors the flag names, so a link reads like the command
 * it carries and can be edited by hand. `?spec=react@18.2.0&layout=single` is
 * the whole design — no encoded blob, nothing to decode before you know what a
 * link will do. It is also live: the address bar follows the controls, so a
 * refresh keeps the command and sharing is copying the URL.
 *
 * **A parameter is validated against the flag it names**, by the schema that
 * flag's own type implies — `layout` against its three choices, `timeout`
 * against the integers, `platform` against the separators the flag itself
 * takes. So `?layout=sideways` is not a layout, is dropped on the way in, and
 * is gone from the URL by the time anybody looks at it. A link is
 * hand-editable, which makes it hand-mistypeable, and one bad parameter should
 * cost that parameter rather than the command.
 *
 * **The list of what travels is an allow-list**, and it is exhaustive: adding a
 * flag to `descriptors` is a type error here until somebody says whether it
 * belongs in a URL. That direction is deliberate. A deny-list makes the safe
 * case the one you have to remember, and the failure it produces — a flag
 * carried into a link nobody meant to share — is silent.
 *
 * **Nothing is dropped quietly.** Only `--registry` is withheld; the file flags
 * travel as the *path* they name. Each of those four carries a marked caveat on
 * the flag itself, which is where somebody is when the question occurs to them.
 * A link that silently runs a different command than the one you were looking
 * at is worse than a link that names a file the recipient has to supply.
 */
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Getter from "effect/SchemaGetter";

import type { FlagDescriptor } from "@packall/cli";
import { descriptors, specsDescriptor } from "@packall/cli";
import type { SearchValues } from "@/lib/router";
import { toQueryString, toSearchValues } from "@/lib/router";
import type { CommandState, FlagKey, FlagValue, FlagValues } from "./command";
import { defaultValues, flagEntries } from "./command";

/**
 * Which flags travel in a link.
 *
 * `satisfies Record<FlagKey, boolean>` is what makes this an allow-list rather
 * than a list: it has to name every flag, so a new one cannot arrive already
 * shareable, and it cannot be forgotten either — the compiler asks.
 *
 * `--registry` is the one `false`. Everything else is a property of the bundle
 * somebody wants; a registry is a property of the network they are on, and a
 * link that carries an internal host to whoever it is forwarded to is telling
 * them something about an infrastructure rather than about a command. The flag
 * is still there to type, in the terminal or on the machine that has it.
 */
const isSharedByFlag = {
	file: true,
	prod: true,
	lockfile: true,
	out: true,
	layout: true,
	layoutThreshold: true,
	archiveName: true,
	allVersions: true,
	maxVersions: true,
	includePrerelease: true,
	optional: true,
	peer: true,
	platform: true,
	registry: false,
	npmrc: true,
	rewriteTarballHost: true,
	timeout: true,
	retries: true,
	concurrency: true,
	dryRun: true,
	verify: true,
	force: true,
	forceSpec: true,
	printAbsolutePath: true,
	json: true,
	quiet: true,
	interactive: true,
	yes: true,
} as const satisfies Record<FlagKey, boolean>;

/**
 * Where a flag means something else once it is in a link, said on the flag.
 *
 * It lives here rather than beside the control that shows it, because it is a
 * fact about sharing rather than about the control, and this is where sharing
 * is decided. The marker on the flag is the only place it is said: there is no
 * copy-link action to repeat it on, since the link is the address bar.
 *
 * Keyed by the descriptor's own `name`, so a rename carries the caveat with it
 * rather than orphaning it.
 */
const caveatByFlag = {
	// The file flags. A shared link is a command, and a command names its
	// inputs — so the path travels and the file does not, rather than the flag
	// being dropped and the link quietly running something else.
	[descriptors.file.name]:
		"A shared link carries this path, not the file. Whoever opens it needs a file of the " +
		"same name, or the run reports it missing.",
	[descriptors.npmrc.name]:
		"A shared link carries this path, not the file — and never its contents. Whoever opens " +
		"it needs their own .npmrc.",
	[descriptors.lockfile.name]:
		"When this names a file rather than a mode, a shared link carries the path and not the " +
		"file.",

	// The one flag withheld, and the only one whose reason is about what a link
	// should contain rather than whether it would work.
	[descriptors.registry.name]: "Not carried in shared links.",
} as const satisfies Record<string, string>;

/** The same list, keyed by a plain string, which is what a descriptor name is. */
export const caveatByName: ReadonlyMap<string, string> = new Map(Object.entries(caveatByFlag));

/**
 * A value that is already what an empty command line would produce.
 *
 * The same rule the command block follows: a link carrying thirty parameters at
 * their defaults hides the two that were chosen, and the reason to put the
 * flags in the URL at all is that somebody can read them.
 */
const isDefault = (key: FlagKey, value: FlagValue): boolean =>
	Array.isArray(value) ? value.length === 0 : value === defaultValues[key];

/*
 * Writing.
 *
 * Hand-written rather than the schemas' encode side, for one reason: a boolean
 * chooses between two *parameter names* — `?dry-run` and `?no-optional` — and a
 * schema over a value has no say in what that value is called.
 */

/** One key and one value, or nothing when the flag has nothing to say. */
type Parameter = { readonly name: string; readonly value: string };

const parameterFor = (descriptor: FlagDescriptor, value: FlagValue): Parameter | undefined => {
	if (descriptor.type._tag === "TextList") {
		// Comma-joined rather than repeated, because that is a spelling the flag
		// itself accepts — `--platform win32,linux` is documented — so the
		// parameter stays a value somebody could paste onto a command line. The
		// specs below are repeated instead, for the same reason inverted: a spec
		// is a positional argument and has no comma form.
		const items: ReadonlyArray<string> = Array.isArray(value) ? value : [];
		const present = items.filter((item) => item.length > 0);

		return present.length === 0
			? undefined
			: { name: descriptor.name, value: present.join(",") };
	}

	// A boolean is its own name, in the two spellings a command line has: the
	// flag, or its negation. Never `=true`, which is a thing nobody types.
	if (typeof value === "boolean") {
		return { name: value ? descriptor.name : `no-${descriptor.name}`, value: "" };
	}

	if (value === undefined || value === "") return undefined;

	return { name: descriptor.name, value: String(value) };
};

/** The parameters a command composes to. */
export const toSearch = (state: CommandState): SearchValues => {
	const search: Record<string, string | ReadonlyArray<string>> = {};

	const specs = state.specs.filter((spec) => spec.length > 0);
	if (specs.length > 0) search[specsDescriptor.name] = specs;

	for (const [key, descriptor] of flagEntries) {
		if (!isSharedByFlag[key]) continue;

		const value = state.values[key];
		if (isDefault(key, value)) continue;

		const parameter = parameterFor(descriptor, value);
		if (parameter === undefined) continue;

		search[parameter.name] = parameter.value;
	}

	return search;
};

/** The query string a command composes to, including the `?`. */
export const toSearchString = (state: CommandState): string => toQueryString(toSearch(state));

/*
 * Reading.
 *
 * One schema per kind of flag, so "does this parameter mean anything" is asked
 * of the same declaration that says what the flag accepts, rather than of a
 * ladder of `typeof` checks written a second time.
 */

/**
 * A command line's whole vocabulary for a boolean.
 *
 * The name alone is the flag — `?dry-run`, exactly as a shell spells it — and
 * `true` and `false` are admitted because a URL is edited by hand and they are
 * the obvious things to reach for. Everything else is not a boolean, and a
 * parameter that is not a boolean is not this flag.
 */
const BooleanText = Schema.Literals(["", "true", "false"]).pipe(
	Schema.decodeTo(Schema.Boolean, {
		decode: Getter.transform((raw: string) => raw !== "false"),
		encode: Getter.transform((value: boolean) => (value ? "" : "false")),
	}),
);

/** Whole numbers only, which is what the flag itself would have parsed. */
const IntegerText = Schema.String.pipe(
	Schema.decodeTo(Schema.Int, { decode: Getter.Number(), encode: Getter.String() }),
);

/** The separators the flag itself takes, so `win32,linux` is two platforms. */
const TextListText = Schema.String.pipe(
	Schema.decodeTo(Schema.Array(Schema.String), {
		decode: Getter.transform((raw: string) =>
			raw.split(/[,\s]+/).filter((item) => item.length > 0),
		),
		encode: Getter.transform((items: ReadonlyArray<string>) => items.join(",")),
	}),
);

/** Anything a text flag would take, which is anything that is not nothing. */
const Text = Schema.String.check(Schema.isMinLength(1));

/** What a parameter reads as, or nothing when it reads as nothing. */
type Reader = (raw: string) => FlagValue | undefined;

const readWith = <A extends FlagValue>(schema: Schema.Codec<A, string>): Reader => {
	const decode = Schema.decodeUnknownOption(schema);

	return (raw) => Option.getOrUndefined(decode(raw));
};

/** The schema the flag's own declaration implies. */
const readerFor = (descriptor: FlagDescriptor): Reader => {
	switch (descriptor.type._tag) {
		case "Boolean":
			return readWith(BooleanText);
		case "Integer":
			return readWith(IntegerText);
		case "Choice":
			return readWith(Schema.Literals(descriptor.type.choices));
		case "TextList":
			return readWith(TextListText);
		default:
			return readWith(Text);
	}
};

/** Which flag a parameter names, whether it negates it, and how to read it. */
type Target = {
	readonly key: FlagKey;
	readonly read: Reader;
	readonly isNegated: boolean;
};

/**
 * Every parameter this page answers to.
 *
 * Built from the allow-list, so a withheld flag is not merely unwritten — it is
 * unreadable too, and a link with `?registry=…` hand-added to it carries
 * nothing.
 */
const targetByParameter: ReadonlyMap<string, Target> = new Map(
	flagEntries.flatMap(([key, descriptor]): ReadonlyArray<[string, Target]> => {
		if (!isSharedByFlag[key]) return [];

		const read = readerFor(descriptor);
		if (descriptor.type._tag !== "Boolean")
			return [[descriptor.name, { key, read, isNegated: false }]];

		return [
			[descriptor.name, { key, read, isNegated: false }],
			[`no-${descriptor.name}`, { key, read, isNegated: true }],
		];
	}),
);

const occurrences = (value: string | ReadonlyArray<string> | undefined): ReadonlyArray<string> => {
	if (value === undefined) return [];

	return typeof value === "string" ? [value] : value;
};

const withValues = (chosen: ReadonlyMap<FlagKey, FlagValue>): FlagValues => ({
	...defaultValues,
	...Object.fromEntries(chosen),
});

/** The command a link describes, with everything it did not mention left alone. */
export const fromSearch = (search: SearchValues): CommandState => {
	const chosen = new Map<FlagKey, FlagValue>();

	for (const [parameter, raw] of Object.entries(search)) {
		if (parameter === specsDescriptor.name) continue;

		const target = targetByParameter.get(parameter);
		if (target === undefined) continue;

		// The last occurrence wins, as the last of two identical flags does.
		const last = occurrences(raw).at(-1);
		if (last === undefined) continue;

		const value = target.read(last);
		if (value === undefined) continue;

		chosen.set(target.key, typeof value === "boolean" && target.isNegated ? !value : value);
	}

	return {
		specs: occurrences(search[specsDescriptor.name]).filter((spec) => spec.length > 0),
		values: withValues(chosen),
	};
};

/**
 * `validateSearch`, as the route wants it.
 *
 * A link is validated by being *understood*: read it as a command, then write
 * that command back out. What survives is exactly what the flags accept, in one
 * spelling — so a parameter naming no flag, or carrying something its flag
 * cannot mean, is gone before any of the page sees it, and the address bar is
 * corrected rather than left displaying a command that is not running.
 *
 * Total, and deliberately so. There is no failing state for a URL: somebody
 * typed something, and the answer to the half of it that made sense is the
 * command they get.
 */
export const validateSearch = (search: Record<string, unknown>): SearchValues =>
	toSearch(fromSearch(toSearchValues(search)));
