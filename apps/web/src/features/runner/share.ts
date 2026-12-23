import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Getter from "effect/SchemaGetter";

import { bundleCommandInput, descriptors } from "@packall/cli";
import type { FlagDescriptor } from "@packall/host/cli";
import { specsDescriptor } from "@packall/host/cli";
import type { SearchValues } from "@/lib/router";
import { toQueryString, toSearchValues } from "@/lib/router";
import type { CommandState, FlagKey, FlagValue, FlagValues } from "./command";
import { commandEntries, defaultValues, flagEntries, flagForBuild } from "./command";

// Require an explicit share decision for every new flag.
const isSharedByFlag = {
	ecosystem: true,
	// The form's package list already travels as repeated `?spec=` parameters.
	spec: false,
	specFile: true,
	npmFile: true,
	pypiFile: true,
	config: true,
	noConfig: true,
	printConfig: true,
	saveConfig: true,
	experimentalPolicy: true,
	prod: true,
	npmLockfile: true,
	pypiLockfile: true,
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
	platformThreshold: true,
	python: true,
	sdist: true,
	// Keep private registry URLs out of links. Fallback depends on that list.
	registry: false,
	registryFallback: false,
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
	nonInteractive: true,
	accessible: true,
	color: true,
	yes: true,
	experimental: true,
	experimentalStrict: true,
} as const satisfies Record<FlagKey, boolean>;

/**
 * Where a flag means something else once it is in a link, shown as a marker on the flag. Keyed by
 * the descriptor's `name`, so a rename carries the caveat with it.
 */
const caveatByFlag = {
	// A shared link carries the path and not the file.
	[descriptors.specFile.name]:
		"A shared link carries these paths, not the files. Whoever opens it needs files of the " +
		"same names, or the run reports them missing.",
	[descriptors.config.name]:
		"A shared link carries only the path. Attach your own configuration file before running.",
	[descriptors.file.name]:
		"A shared link carries this path, not the file. Whoever opens it needs a file of the " +
		"same name, or the run reports it missing.",
	[descriptors.npmrc.name]:
		"A shared link carries this path, not the file — and never its contents. Whoever opens " +
		"it needs their own .npmrc.",
	[descriptors.lockfile.name]:
		"When this names a file rather than a mode, a shared link carries the path and not the " +
		"file.",

	[descriptors.registry.name]: "Not carried in shared links.",
	[descriptors.registryFallback.name]: "Not carried in shared links.",
} as const satisfies Record<string, string>;

/** The same list, keyed by a plain string. */
export const caveatByName: ReadonlyMap<string, string> = new Map(Object.entries(caveatByFlag));

/** A link leaves out parameters at their default, so it shows only what was chosen. */
const isDefault = (key: FlagKey, value: FlagValue): boolean =>
	Array.isArray(value) ? value.length === 0 : value === defaultValues[key];

/* Hand-written rather than the schemas' encode side, because a boolean chooses between two
   parameter names, `?dry-run` and `?no-optional`. */

type Parameter = { readonly name: string; readonly value: string | ReadonlyArray<string> };

const presentIn = (value: FlagValue): ReadonlyArray<string> => {
	const items: ReadonlyArray<string> = Array.isArray(value) ? value : [];

	return items.filter((item) => item.length > 0);
};

const parameterFor = (descriptor: FlagDescriptor, value: FlagValue): Parameter | undefined => {
	if (descriptor.type._tag === "FileList" || descriptor.type._tag === "TextList") {
		// One parameter per occurrence. A wildcard after a URL in the same
		// --experimental value does not grant the approval a separate flag would.
		const items = presentIn(value);
		const [first] = items;
		if (first === undefined) return undefined;
		return { name: descriptor.name, value: items.length === 1 ? first : items };
	}

	// A boolean is its own name: the flag, or its negation.
	if (typeof value === "boolean") {
		return { name: value ? descriptor.name : `no-${descriptor.name}`, value: "" };
	}

	if (value === undefined || value === "") return undefined;

	return { name: descriptor.name, value: String(value) };
};

export const toSearch = (state: CommandState): SearchValues => {
	const search: Record<string, string | ReadonlyArray<string>> = {};

	const specs = state.specs.filter((spec) => spec.length > 0);
	if (specs.length > 0) search[specsDescriptor.name] = specs;

	for (const [key, descriptor] of commandEntries(state.values)) {
		if (!isSharedByFlag[key]) continue;

		const value = state.values[key];
		if (isDefault(key, value)) continue;

		const parameter = parameterFor(flagForBuild(descriptor), value);
		if (parameter === undefined) continue;

		search[parameter.name] = parameter.value;
	}

	return search;
};

export const toSearchString = (state: CommandState): string => toQueryString(toSearch(state));

/* One schema for each kind of flag, taken from the declaration that says what the flag accepts. */

/**
 * The name alone is the flag, `?dry-run`, as a shell spells it. `true` and `false` are accepted
 * because a URL can be edited by hand. Any other value leaves the parameter out.
 */
const BooleanText = Schema.Literals(["", "true", "false"]).pipe(
	Schema.decodeTo(Schema.Boolean, {
		decode: Getter.transform((raw: string) => raw !== "false"),
		encode: Getter.transform((value: boolean) => (value ? "" : "false")),
	}),
);

/** Use the same string decoder as the CLI integer flags. */
const IntegerText = Schema.toCodecStringTree(Schema.Int);

/** Any nonempty text. */
const Text = Schema.String.check(Schema.isMinLength(1));

type Reader = (raw: ReadonlyArray<string>) => FlagValue | undefined;

const readWith = <A extends FlagValue>(schema: Schema.Decoder<A>): Reader => {
	const decode = Schema.decodeUnknownOption(schema);

	// The last occurrence wins, as the last of two identical flags does.
	return (raw) => Option.getOrUndefined(decode(raw.at(-1)));
};

// The CLI parses each occurrence, including comma-separated values from
// older links. Even a lone comma can override a configured list.
const readEach: Reader = (raw) => {
	const present = raw.filter((item) => item.length > 0);

	return present.length === 0 ? undefined : present;
};

const readerFor = (descriptor: FlagDescriptor): Reader => {
	switch (descriptor.type._tag) {
		case "Boolean":
			return readWith(BooleanText);
		case "Integer":
			return readWith(IntegerText);
		case "Choice":
			return readWith(Schema.Literals(descriptor.type.choices));
		case "TextList":
		case "FileList":
			return readEach;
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
 * Every parameter this page answers to. Built from the allow-list, so a link with `?registry=…`
 * added by hand carries nothing.
 */
const targetByParameter: ReadonlyMap<string, Target> = new Map(
	flagEntries.flatMap(([key, descriptor]): ReadonlyArray<[string, Target]> => {
		if (!isSharedByFlag[key]) return [];

		const read = readerFor(descriptor);
		const { name, ecosystem } = descriptor;
		const names = ecosystem ? [ecosystem + ":" + name] : [];
		// Older links always used flat plugin keys. Only file and lockfile
		// were shared by both readers and need the selected default to disambiguate.
		if (name !== "file" && name !== "lockfile") names.push(name);
		return names.flatMap((parameter): Array<[string, Target]> => {
			const positive: [string, Target] = [parameter, { key, read, isNegated: false }];
			return descriptor.type._tag === "Boolean"
				? [positive, ["no-" + parameter, { key, read, isNegated: true }]]
				: [positive];
		});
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
	const primary =
		readerFor(descriptors.ecosystem)(occurrences(search["ecosystem"])) ??
		bundleCommandInput.default;

	for (const [parameter, raw] of Object.entries(search)) {
		if (parameter === specsDescriptor.name) continue;

		const name =
			parameter === "file" || parameter === "lockfile"
				? primary + ":" + parameter
				: parameter;
		const target = targetByParameter.get(name);
		if (target === undefined) continue;

		const value = target.read(occurrences(raw));
		if (value === undefined) continue;

		chosen.set(target.key, typeof value === "boolean" && target.isNegated ? !value : value);
	}

	return {
		specs: occurrences(search[specsDescriptor.name]).filter((spec) => spec.length > 0),
		values: withValues(chosen),
	};
};

/**
 * Always false off the runner. The reader is leaving for that page, and writing
 * the address would bring them back.
 */
export const isStaleAddress = (
	location: { readonly pathname: string; readonly searchStr: string },
	search: string,
): boolean => /^\/run(?:\/|$)/.test(location.pathname) && location.searchStr !== search;

/**
 * Reads a link as a command and writes that command back out. A parameter that names no flag, or a
 * value its flag does not accept, is dropped before the page sees it, and the address bar is
 * corrected. It never fails.
 */
export const validateSearch = (search: Record<string, unknown>): SearchValues =>
	toSearch(fromSearch(toSearchValues(search)));
