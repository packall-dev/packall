import { Argument, Flag } from "effect/cli";

import { configDescriptors } from "./descriptors.js";
import type {
	ExperimentalDescriptors,
	FlagDescriptor,
	SharedDescriptors,
	specsDescriptorFor,
} from "./descriptors.js";

export const common =
	<A>(descriptor: FlagDescriptor) =>
	(flag: Flag.Flag<A>): Flag.Flag<A> => {
		const { routing, description } = descriptor;
		let out = Flag.withDescription(
			flag,
			routing === undefined ? description : `[${routing.label}] ${description}`,
		);
		if (descriptor.alias !== undefined) out = Flag.withAlias(out, descriptor.alias);
		if (descriptor.metavar !== undefined) out = Flag.withMetavar(out, descriptor.metavar);
		return out;
	};

type Descriptor<T extends FlagDescriptor["type"]["_tag"]> = FlagDescriptor & {
	readonly type: Extract<FlagDescriptor["type"], { readonly _tag: T }>;
};

// One builder per shape, not one generic builder, because the types are the
// point: `Command.make` derives the handler's argument from the exact type of
// each `Flag`, so `Flag<boolean>` and `Flag<Option<boolean>>` have to stay
// distinguishable all the way through. A single builder returning a union would
// collapse `Config` into something the handler could not read. `surface.test.ts`
// asserts the result through the real parser.
const booleanFlag = (
	descriptor: Descriptor<"Boolean"> & {
		readonly type: { readonly default: boolean };
	},
): Flag.Flag<boolean> =>
	Flag.Boolean(descriptor.name).pipe(
		common(descriptor),
		Flag.withDefault(descriptor.type.default),
	);

/** A boolean whose absence is meaningful — see `--force`. */
const booleanOptionalFlag = (descriptor: Descriptor<"Boolean">) =>
	Flag.Boolean(descriptor.name).pipe(common(descriptor), Flag.optional);

const integerFlag = (
	descriptor: Descriptor<"Integer"> & {
		readonly type: { readonly default: number };
	},
): Flag.Flag<number> =>
	Flag.Int(descriptor.name).pipe(common(descriptor), Flag.withDefault(descriptor.type.default));

const integerOptionalFlag = (descriptor: Descriptor<"Integer">) =>
	Flag.Int(descriptor.name).pipe(common(descriptor), Flag.optional);

const textFlag = (
	descriptor: Descriptor<"Text"> & {
		readonly type: { readonly default: string };
	},
): Flag.Flag<string> =>
	Flag.String(descriptor.name).pipe(
		common(descriptor),
		Flag.withDefault(descriptor.type.default),
	);

const textOptionalFlag = (descriptor: Descriptor<"Text">) =>
	Flag.String(descriptor.name).pipe(common(descriptor), Flag.optional);

/** Repeatable; absent yields an empty list rather than nothing. */
const textListFlag = (descriptor: Descriptor<"TextList">) =>
	Flag.String(descriptor.name).pipe(common(descriptor), Flag.atLeast(0));

export const choiceFlag = <const T extends ReadonlyArray<string>>(
	descriptor: Descriptor<"Choice"> & { readonly type: { readonly choices: T } },
) =>
	Flag.Literals(descriptor.name, descriptor.type.choices).pipe(common(descriptor), Flag.optional);

const fileFlag = (descriptor: Descriptor<"File">) =>
	Flag.File(descriptor.name, { mustExist: descriptor.type.mustExist }).pipe(
		common(descriptor),
		Flag.optional,
	);

/** Repeatable; absent yields an empty list rather than nothing. */
const fileListFlag = (descriptor: Descriptor<"FileList">) =>
	Flag.File(descriptor.name, { mustExist: descriptor.type.mustExist }).pipe(
		common(descriptor),
		Flag.atLeast(0),
	);

const directoryFlag = (descriptor: Descriptor<"Directory">): Flag.Flag<string> =>
	Flag.Directory(descriptor.name).pipe(
		common(descriptor),
		Flag.withDefault(descriptor.type.default),
	);

export const specsArgumentFor = (descriptor: ReturnType<typeof specsDescriptorFor>) =>
	Argument.String(descriptor.name).pipe(
		Argument.withMetavar(descriptor.metavar),
		Argument.withDescription(descriptor.description),
		Argument.variadic,
	);

/** The parser for every flag in `sharedDescriptors`, under the same keys. */
export const sharedFlagsFor = (sharedDescriptors: SharedDescriptors) =>
	({
		spec: textListFlag(sharedDescriptors.spec),
		specFile: fileListFlag(sharedDescriptors.specFile),
		file: fileFlag(sharedDescriptors.file),
		prod: booleanOptionalFlag(sharedDescriptors.prod),
		lockfile: textOptionalFlag(sharedDescriptors.lockfile),
		out: directoryFlag(sharedDescriptors.out),
		layout: choiceFlag(sharedDescriptors.layout),
		layoutThreshold: integerOptionalFlag(sharedDescriptors.layoutThreshold),
		archiveName: textOptionalFlag(sharedDescriptors.archiveName),
		allVersions: booleanFlag(sharedDescriptors.allVersions),
		maxVersions: integerOptionalFlag(sharedDescriptors.maxVersions),
		includePrerelease: booleanFlag(sharedDescriptors.includePrerelease),
		platform: textListFlag(sharedDescriptors.platform),
		platformThreshold: integerOptionalFlag(sharedDescriptors.platformThreshold),
		registry: textListFlag(sharedDescriptors.registry),
		registryFallback: booleanOptionalFlag(sharedDescriptors.registryFallback),
		timeout: integerOptionalFlag(sharedDescriptors.timeout),
		retries: integerOptionalFlag(sharedDescriptors.retries),
		concurrency: integerOptionalFlag(sharedDescriptors.concurrency),
		dryRun: booleanFlag(sharedDescriptors.dryRun),
		verify: booleanFlag(sharedDescriptors.verify),
		force: booleanOptionalFlag(sharedDescriptors.force),
		forceSpec: textListFlag(sharedDescriptors.forceSpec),
		printAbsolutePath: booleanFlag(sharedDescriptors.printAbsolutePath),
		json: booleanFlag(sharedDescriptors.json),
		quiet: booleanFlag(sharedDescriptors.quiet),
		interactive: booleanFlag(sharedDescriptors.interactive),
		nonInteractive: booleanFlag(sharedDescriptors.nonInteractive),
		accessible: booleanFlag(sharedDescriptors.accessible),
		color: booleanFlag(sharedDescriptors.color),
		yes: booleanFlag(sharedDescriptors.yes),
	}) satisfies Record<keyof SharedDescriptors, Flag.Flag<unknown>>;

export const configSourceFlags = () => ({
	config: textOptionalFlag(configDescriptors.config),
	noConfig: booleanFlag(configDescriptors.noConfig),
});

export const configurationFlags = () => ({
	...configSourceFlags(),
	printConfig: booleanFlag(configDescriptors.printConfig),
	saveConfig: textOptionalFlag(configDescriptors.saveConfig),
});

/** The parsers for `--experimental` and `--experimental-strict`, under the same keys. */
export const experimentalFlagsFor = (descriptors: ExperimentalDescriptors) => ({
	experimental: textListFlag(descriptors.experimental),
	experimentalStrict: booleanFlag(descriptors.experimentalStrict),
});

/**
 * The parser for any one flag, built from its descriptor.
 *
 * The value is `unknown` here because the descriptor's own type is gone by the
 * time one arrives from a plugin. `FlagValue` names what each shape parses to.
 */
export const flagFor = (descriptor: FlagDescriptor): Flag.Flag<unknown> => {
	const { type } = descriptor;

	switch (type._tag) {
		case "Boolean": {
			const fallback = type.default;
			return fallback === undefined
				? booleanOptionalFlag({ ...descriptor, type })
				: booleanFlag({ ...descriptor, type: { ...type, default: fallback } });
		}
		case "Integer": {
			const fallback = type.default;
			return fallback === undefined
				? integerOptionalFlag({ ...descriptor, type })
				: integerFlag({ ...descriptor, type: { ...type, default: fallback } });
		}
		case "Text": {
			const fallback = type.default;
			return fallback === undefined
				? textOptionalFlag({ ...descriptor, type })
				: textFlag({ ...descriptor, type: { ...type, default: fallback } });
		}
		case "IntegerList":
			return Flag.Int(descriptor.name).pipe(common<number>(descriptor), Flag.atLeast(0));
		case "BooleanList":
			return Flag.Boolean(descriptor.name).pipe(common<boolean>(descriptor), Flag.atLeast(0));
		case "TextList":
			return textListFlag({ ...descriptor, type });
		case "Choice":
			return choiceFlag({ ...descriptor, type });
		case "File":
			return fileFlag({ ...descriptor, type });
		case "FileList":
			return fileListFlag({ ...descriptor, type });
		case "Directory":
			return directoryFlag({ ...descriptor, type });
	}
};
