import type { Command } from "effect/cli";
import { Completions, Prompt } from "effect/cli";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Terminal from "effect/Terminal";

import { prefixedEcosystemId } from "@packall/core";
import { flagsOf, WizardRouting } from "./command.js";
import type { FlagDescriptor } from "./descriptors.js";
import { integerPrompt } from "./prompts/integer.js";

const ESC = "\u001b[";
const RESET = `${ESC}0m`;
const BOLD = `${ESC}1m`;
const GREEN = `${ESC}32m`;
const MAGENTA = `${ESC}35m`;
const WHITE = `${ESC}37m`;
const BLACK_BRIGHT = `${ESC}90m`;
const CYAN_BRIGHT = `${ESC}96m`;

// Exact case-sensitive literals accepted by Effect's `Primitive.Boolean`.
const BOOLEAN_LITERALS = new Set(["true", "1", "y", "yes", "on", "false", "0", "n", "no", "off"]);

// Matches Effect's CLI lexer: negative numbers are positional values, not short clusters.
const NEGATIVE_NUMBER = /^-(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

const BUILTIN_GLOBAL_FLAG_SPECS: ReadonlyArray<FlagSpec> = [
	{ name: "help", aliases: ["h"], isBoolean: true },
	{ name: "version", aliases: ["v"], isBoolean: true },
	{ name: "wizard", aliases: [], isBoolean: true },
	{ name: "completions", aliases: [], isBoolean: false },
	{ name: "log-level", aliases: [], isBoolean: false },
];

type FlagSpec = {
	readonly name: string;
	readonly aliases: ReadonlyArray<string>;
	readonly isBoolean: boolean;
	readonly flatAlias?: string | undefined;
};

type FlagEntry = {
	readonly spec: FlagSpec;
	readonly negated: boolean;
	readonly flatAlias?: string | undefined;
};

type FlagLookup = {
	readonly byLong: ReadonlyMap<string, FlagEntry>;
	readonly byShort: ReadonlyMap<string, FlagEntry>;
};

type Supplied = {
	readonly flags: ReadonlySet<string>;
	readonly flatFlags: ReadonlySet<string>;
	readonly values: ReadonlyMap<string, ReadonlyArray<string>>;
	readonly positionalCount: number;
};

type SplitArgs = {
	readonly before: ReadonlyArray<string>;
	readonly trailing: ReadonlyArray<string>;
};

export type WizardRequest = {
	readonly enabled: boolean;
	readonly commandPath: ReadonlyArray<string>;
};

export type WizardResult = {
	readonly run: boolean;
	readonly args: ReadonlyArray<string>;
};

const annotate = (colors: boolean, text: string, ...codes: ReadonlyArray<string>): string =>
	colors ? `${codes.join("")}${text}${RESET}` : text;

const formatShellArg = (arg: string): string =>
	/^[A-Za-z0-9_./:@%+=,-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'"'"'`)}'`;

const wrapCommand = (commandLine: ReadonlyArray<string>): ReadonlyArray<string> => {
	const width = 88;
	const firstIndent = "  $ ";
	const continuationIndent = "    ";
	const lines: Array<string> = [];
	let current = firstIndent;
	for (const arg of commandLine.map(formatShellArg)) {
		const separator = current === firstIndent || current === continuationIndent ? "" : " ";
		if (current.length + separator.length + arg.length > width && current !== firstIndent) {
			lines.push(`${current} \\`);
			current = `${continuationIndent}${arg}`;
		} else {
			current += `${separator}${arg}`;
		}
	}
	if (current !== firstIndent) lines.push(current);
	return lines;
};

const renderCommandBlock = (
	label: string,
	commandLine: ReadonlyArray<string>,
	colors: boolean,
	commandColor: string,
	labelColor = WHITE,
): string =>
	[
		annotate(colors, label, BOLD, labelColor),
		...wrapCommand(commandLine).map((line) => annotate(colors, line, commandColor)),
		"",
	].join("\n");

const renderIntroduction = (
	name: string,
	version: string,
	summary: string | undefined,
	colors: boolean,
): string => {
	const title = `${annotate(colors, name, BOLD, CYAN_BRIGHT)} ${annotate(colors, `v${version}`, WHITE)} ${annotate(colors, "· Command wizard", BOLD, WHITE)}`;
	return [
		title,
		...(summary === undefined || summary.length === 0 ? [] : [summary]),
		annotate(colors, "Build a command interactively. Press Ctrl+C to cancel.", BLACK_BRIGHT),
		"",
	].join("\n");
};

const renderSection = (commandName: string, section: string, colors: boolean): string =>
	`${annotate(colors, commandName.toUpperCase(), BOLD, CYAN_BRIGHT)} ${annotate(colors, "·", BLACK_BRIGHT)} ${annotate(colors, section, BOLD, WHITE)}`;

const humanize = (name: string): string => {
	const words = name.split(/[-_]+/).filter((word) => word.length > 0);
	const [first, ...rest] = words;
	if (first === undefined) return name;
	return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ");
};

const flagLabel = (name: string, description: string | undefined): string => {
	const trimmed = description?.trim();
	const label = trimmed !== undefined && trimmed.length <= 32 ? trimmed : humanize(name);
	return `${label} (--${name})`;
};

const flagTokens = (name: string, values: ReadonlyArray<string>, optionalValue = false): string[] =>
	values.flatMap((value) =>
		optionalValue || (value.startsWith("-") && value.length > 1)
			? [`--${name}=${value}`]
			: [`--${name}`, value],
	);

const isBooleanLiteral = (token: string | undefined): boolean =>
	token !== undefined && BOOLEAN_LITERALS.has(token);

export const stripWizardArgs = (args: ReadonlyArray<string>): Array<string> => {
	const out: Array<string> = [];
	for (let i = 0; i < args.length; i += 1) {
		const arg = args[i];
		if (arg === undefined) continue;
		if (arg === "--") {
			out.push(...args.slice(i));
			break;
		}
		if (arg === "--wizard") {
			if (isBooleanLiteral(args[i + 1])) i += 1;
			continue;
		}
		if (
			arg === "--no-wizard" ||
			arg.startsWith("--wizard=") ||
			arg.startsWith("--no-wizard=")
		) {
			continue;
		}
		out.push(arg);
	}
	return out;
};

const splitArgs = (rawArgs: ReadonlyArray<string>): SplitArgs => {
	const cleaned = stripWizardArgs(rawArgs);
	const separator = cleaned.indexOf("--");
	if (separator === -1) return { before: cleaned, trailing: [] };
	return { before: cleaned.slice(0, separator), trailing: cleaned.slice(separator + 1) };
};

const registerIfMissing = (map: Map<string, FlagEntry>, name: string, entry: FlagEntry): void => {
	if (!map.has(name)) map.set(name, entry);
};

const collectFlatOwners = (
	specs: ReadonlyArray<FlagSpec>,
	taken: ReadonlyMap<string, FlagEntry>,
): ReadonlyMap<string, ReadonlyArray<FlagSpec>> => {
	const groups = new Map<string, Array<FlagSpec>>();
	for (const spec of specs) {
		if (spec.flatAlias === undefined || taken.has(spec.flatAlias)) continue;
		const owners = groups.get(spec.flatAlias);
		if (owners !== undefined) owners.push(spec);
		else groups.set(spec.flatAlias, [spec]);
	}
	return groups;
};

const registerFlagSpecs = (
	byLong: Map<string, FlagEntry>,
	byShort: Map<string, FlagEntry>,
	specs: ReadonlyArray<FlagSpec>,
): void => {
	// Match Effect's `resolveFlag` precedence: canonical name > negation > alias.
	for (const spec of specs) {
		const entry: FlagEntry = { spec, negated: false };
		registerIfMissing(byLong, spec.name, entry);
		if (spec.name.length === 1) registerIfMissing(byShort, spec.name, entry);
	}
	for (const spec of specs) {
		if (spec.isBoolean) {
			registerIfMissing(byLong, `no-${spec.name}`, { spec, negated: true });
		}
	}
	for (const spec of specs) {
		const entry: FlagEntry = { spec, negated: false };
		for (const alias of spec.aliases) {
			registerIfMissing(byLong, alias, entry);
			if (alias.length === 1) registerIfMissing(byShort, alias, entry);
		}
	}
};

const registerFlatAliases = (
	byLong: Map<string, FlagEntry>,
	byShort: Map<string, FlagEntry>,
	specs: ReadonlyArray<FlagSpec>,
): void => {
	for (const [flatName, owners] of collectFlatOwners(specs, byLong)) {
		const isBoolean = owners.some((owner) => owner.isBoolean);
		const flatSpec: FlagSpec = { name: flatName, aliases: [], isBoolean };
		const entry: FlagEntry = { spec: flatSpec, negated: false, flatAlias: flatName };
		registerIfMissing(byLong, flatName, entry);
		if (flatName.length === 1) registerIfMissing(byShort, flatName, entry);
		if (owners.every((owner) => owner.isBoolean)) {
			registerIfMissing(byLong, `no-${flatName}`, {
				spec: flatSpec,
				negated: true,
				flatAlias: flatName,
			});
		}
	}
};

const buildFlagLookup = (specs: ReadonlyArray<FlagSpec>): FlagLookup => {
	const byLong = new Map<string, FlagEntry>();
	const byShort = new Map<string, FlagEntry>();
	registerFlagSpecs(byLong, byShort, BUILTIN_GLOBAL_FLAG_SPECS);
	registerFlagSpecs(byLong, byShort, specs);
	registerFlatAliases(byLong, byShort, specs);
	return { byLong, byShort };
};

const isValueToken = (token: string): boolean =>
	!token.startsWith("-") ||
	token.length === 1 ||
	NEGATIVE_NUMBER.test(token) ||
	token.startsWith("--=");

const recordFlag = (entry: FlagEntry, flags: Set<string>, flatFlags: Set<string>): void => {
	if (entry.flatAlias !== undefined) flatFlags.add(entry.flatAlias);
	else flags.add(entry.spec.name);
};

const recordValue = (values: Map<string, Array<string>>, name: string, value: string): void => {
	const list = values.get(name);
	if (list !== undefined) list.push(value);
	else values.set(name, [value]);
};

const consumesNextValue = (
	matched: FlagSpec,
	negated: boolean,
	nextToken: string | undefined,
): boolean => {
	if (nextToken === undefined || !isValueToken(nextToken)) return false;
	if (!matched.isBoolean) return true;
	return !negated && isBooleanLiteral(nextToken);
};

const consumeLongFlag = (
	token: string,
	nextToken: string | undefined,
	lookup: FlagLookup,
	flags: Set<string>,
	flatFlags: Set<string>,
	values: Map<string, Array<string>>,
): number => {
	const eq = token.indexOf("=");
	const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
	const entry = lookup.byLong.get(name);
	if (entry === undefined) return 0;
	recordFlag(entry, flags, flatFlags);
	if (eq !== -1) {
		recordValue(values, entry.spec.name, token.slice(eq + 1));
		return 0;
	}
	if (!consumesNextValue(entry.spec, entry.negated, nextToken)) return 0;
	if (nextToken !== undefined) recordValue(values, entry.spec.name, nextToken);
	return 1;
};

const consumeShortCluster = (
	token: string,
	nextToken: string | undefined,
	lookup: FlagLookup,
	flags: Set<string>,
	flatFlags: Set<string>,
	values: Map<string, Array<string>>,
): number => {
	const eq = token.indexOf("=");
	const cluster = eq === -1 ? token.slice(1) : token.slice(1, eq);
	let last: FlagEntry | undefined;
	for (const ch of cluster) {
		const matched = lookup.byShort.get(ch);
		if (matched !== undefined) recordFlag(matched, flags, flatFlags);
		last = matched;
	}
	if (last === undefined) return 0;
	if (eq !== -1) {
		recordValue(values, last.spec.name, token.slice(eq + 1));
		return 0;
	}
	if (!consumesNextValue(last.spec, false, nextToken)) return 0;
	if (nextToken !== undefined) recordValue(values, last.spec.name, nextToken);
	return 1;
};

const matchesSubcommand = (token: string, command: Command.Command.Any): boolean =>
	token === command.name || token === command.alias;

const collectSupplied = (
	before: ReadonlyArray<string>,
	trailing: ReadonlyArray<string>,
	specs: ReadonlyArray<FlagSpec>,
	positionalMapsToSpec: boolean,
	subcommandSteps: ReadonlyArray<Command.Command.Any>,
): Supplied => {
	const lookup = buildFlagLookup(specs);
	const flags = new Set<string>();
	const flatFlags = new Set<string>();
	const values = new Map<string, Array<string>>();
	let positionalCount = trailing.length;
	let subcommandIndex = 0;

	for (let i = 0; i < before.length; i += 1) {
		const token = before[i];
		if (token === undefined) continue;
		if (isValueToken(token)) {
			const expected = subcommandSteps[subcommandIndex];
			if (expected !== undefined && matchesSubcommand(token, expected)) {
				subcommandIndex += 1;
			} else {
				positionalCount += 1;
			}
		} else if (token.startsWith("--")) {
			i += consumeLongFlag(token, before[i + 1], lookup, flags, flatFlags, values);
		} else {
			i += consumeShortCluster(token, before[i + 1], lookup, flags, flatFlags, values);
		}
	}

	if (positionalMapsToSpec && positionalCount > 0) flags.add("spec");
	return { flags, flatFlags, values, positionalCount };
};

const getCommandsAtPath = (
	command: Command.Command.Any,
	commandPath: ReadonlyArray<string>,
): ReadonlyArray<Command.Command.Any> => {
	const chain: Array<Command.Command.Any> = [command];
	let current = command;
	for (const name of commandPath.slice(1)) {
		const child = current.subcommands
			.flatMap((group) => group.commands)
			.find((candidate) => candidate.name === name || candidate.alias === name);
		if (child === undefined) break;
		chain.push(child);
		current = child;
	}
	return chain;
};

const visibleSubcommandsOf = (command: Command.Command.Any): ReadonlyArray<Command.Command.Any> =>
	command.subcommands.flatMap((group) => group.commands.filter((child) => !child.unlisted));

const promptBooleanValue = (message: string) =>
	Effect.map(
		Prompt.run(
			Prompt.Confirm({
				message,
				label: { confirm: "true", deny: "false" },
				placeholder: { defaultConfirm: "(T/f)", defaultDeny: "(t/F)" },
			}),
		),
		String,
	);

const promptChoiceValue = (message: string, choices: ReadonlyArray<string>) =>
	Prompt.run(
		Prompt.Select({
			message,
			choices: choices.map((choice) => ({ title: choice, value: choice })),
		}),
	);

const promptCount = (label: string, min: number) =>
	Prompt.run(integerPrompt({ message: `${label} count`, initial: min, min }));

const promptDescriptorItem = (label: string, type: FlagDescriptor["type"]) => {
	if (type._tag === "Boolean" || type._tag === "BooleanList") return promptBooleanValue(label);
	if (type._tag === "Choice") return promptChoiceValue(label, type.choices);
	if (type._tag === "Integer" || type._tag === "IntegerList") {
		return Effect.map(Prompt.run(integerPrompt({ message: label })), String);
	}
	return Prompt.run(Prompt.String({ message: label }));
};

const isListType = (type: FlagDescriptor["type"]): boolean =>
	type._tag === "TextList" ||
	type._tag === "IntegerList" ||
	type._tag === "BooleanList" ||
	type._tag === "FileList";

const promptDescriptorFlag = (
	descriptor: FlagDescriptor,
): Effect.Effect<Array<string>, Terminal.QuitError, Prompt.Environment> =>
	Effect.gen(function* () {
		const label = flagLabel(descriptor.name, descriptor.description);
		const list = isListType(descriptor.type);
		const optional = !list || descriptor.ecosystem !== undefined;
		if (optional) {
			const include = yield* Prompt.run(
				Prompt.Confirm({ message: `Set ${label}?`, initial: false }),
			);
			if (!include) {
				yield* Console.log();
				return [];
			}
		}
		const count = list
			? yield* promptCount(label, descriptor.ecosystem !== undefined ? 1 : 0)
			: 1;
		const values: Array<string> = [];
		for (let i = 0; i < count; i += 1) {
			values.push(yield* promptDescriptorItem(label, descriptor.type));
		}
		yield* Console.log();
		return values;
	});

const promptCompletionValue = (
	message: string,
	type: Completions.FlagType | Completions.ArgumentType,
) => {
	switch (type._tag) {
		case "Boolean":
			return promptBooleanValue(message);
		case "Choice":
			return promptChoiceValue(message, type.values);
		case "Int":
			return Effect.map(Prompt.run(integerPrompt({ message })), String);
		case "Finite":
			return Effect.map(Prompt.run(Prompt.Number({ message })), String);
		case "Date":
			return Effect.map(Prompt.run(Prompt.Date({ message })), (date) => date.toISOString());
		case "String":
		case "Path":
			return Prompt.run(Prompt.String({ message }));
	}
};

const promptCompletionFlag = (
	flag: Completions.FlagDescriptor,
): Effect.Effect<Array<string>, Terminal.QuitError, Prompt.Environment> =>
	Effect.gen(function* () {
		const label = flagLabel(flag.name, flag.description);
		const include = yield* Prompt.run(
			Prompt.Confirm({ message: `Set ${label}?`, initial: false }),
		);
		if (!include) {
			yield* Console.log();
			return [];
		}
		const value = yield* promptCompletionValue(label, flag.type);
		yield* Console.log();
		return flagTokens(flag.name, [value], flag.optionalValue === true);
	});

const promptCompletionArgument = (
	arg: Completions.ArgumentDescriptor,
): Effect.Effect<Array<string>, Terminal.QuitError, Prompt.Environment> =>
	Effect.gen(function* () {
		const label = humanize(arg.name);
		if (!arg.required && !arg.variadic) {
			const include = yield* Prompt.run(
				Prompt.Confirm({ message: `Set ${label}?`, initial: false }),
			);
			if (!include) {
				yield* Console.log();
				return [];
			}
		}
		const count = arg.variadic ? yield* promptCount(label, arg.required ? 1 : 0) : 1;
		const values: Array<string> = [];
		for (let i = 0; i < count; i += 1) {
			values.push(yield* promptCompletionValue(label, arg.type));
		}
		yield* Console.log();
		return values;
	});

const descriptorSpecs = (descriptors: ReadonlyArray<FlagDescriptor>): ReadonlyArray<FlagSpec> =>
	descriptors.map((descriptor) => ({
		name: descriptor.name,
		aliases: descriptor.alias === undefined ? [] : [descriptor.alias],
		isBoolean: descriptor.type._tag === "Boolean" || descriptor.type._tag === "BooleanList",
		flatAlias:
			descriptor.ecosystem !== undefined &&
			descriptor.name.startsWith(`${descriptor.ecosystem}:`)
				? descriptor.name.slice(descriptor.ecosystem.length + 1)
				: undefined,
	}));

const completionSpecs = (
	flags: ReadonlyArray<Completions.FlagDescriptor>,
): ReadonlyArray<FlagSpec> =>
	flags.map((flag) => ({
		name: flag.name,
		aliases: flag.aliases,
		isBoolean: flag.type._tag === "Boolean",
	}));

const subcommandChoice = (item: Command.Command.Any): Prompt.SelectChoice<Command.Command.Any> => {
	const description = item.shortDescription ?? item.description;
	return description === undefined
		? { title: item.name, value: item }
		: { title: item.name, value: item, description };
};

const remainingArguments = (
	args: ReadonlyArray<Completions.ArgumentDescriptor>,
	suppliedCount: number,
): ReadonlyArray<Completions.ArgumentDescriptor> => {
	let skip = suppliedCount;
	const out: Array<Completions.ArgumentDescriptor> = [];
	for (const arg of args) {
		if (skip > 0) {
			skip = arg.variadic ? 0 : skip - 1;
			continue;
		}
		out.push(arg);
	}
	return out;
};

const combineArgs = (
	commandLine: ReadonlyArray<string>,
	trailing: ReadonlyArray<string>,
): ReadonlyArray<string> =>
	trailing.length > 0 ? [...commandLine, "--", ...trailing] : [...commandLine];

const resolvePrimary = (
	routing: WizardRouting | undefined,
	ecosystemValues: ReadonlyArray<string> | undefined,
): string | undefined => {
	if (routing === undefined) return undefined;
	const chosen = ecosystemValues?.at(-1);
	if (chosen === undefined) return routing.default;
	return routing.names.get(chosen) ?? routing.default;
};

const registryOwnersFor = (
	registries: ReadonlyArray<string>,
	primary: string | undefined,
	routing: WizardRouting | undefined,
): ReadonlySet<string> => {
	const owners = new Set<string>();
	if (primary === undefined || routing === undefined) return owners;
	for (const value of registries) {
		const prefix = prefixedEcosystemId(value, (key) => routing.names.has(key));
		owners.add(prefix === undefined ? primary : (routing.names.get(prefix) ?? primary));
	}
	return owners;
};

const SCOPED_SHARED = new Set(["file", "lockfile", "registry"]);

const scopedConflict = (
	descriptor: FlagDescriptor,
	ecosystem: string,
	activeFlags: ReadonlySet<string>,
	flatFlags: ReadonlySet<string>,
	primary: string,
	registryOwners: ReadonlySet<string>,
): boolean => {
	const field = descriptor.name.slice(ecosystem.length + 1);
	if (field === "registry") return registryOwners.has(ecosystem);
	if (ecosystem !== primary) return false;
	return flatFlags.has(field) || (SCOPED_SHARED.has(field) && activeFlags.has(field));
};

const conflictsWithSupplied = (
	descriptor: FlagDescriptor,
	activeFlags: ReadonlySet<string>,
	flatFlags: ReadonlySet<string>,
	primary: string | undefined,
	registryOwners: ReadonlySet<string>,
): boolean => {
	if (primary === undefined) return false;
	if (descriptor.ecosystem !== undefined) {
		return scopedConflict(
			descriptor,
			descriptor.ecosystem,
			activeFlags,
			flatFlags,
			primary,
			registryOwners,
		);
	}
	return SCOPED_SHARED.has(descriptor.name) && activeFlags.has(`${primary}:${descriptor.name}`);
};

const promptBundleFlags = (
	descriptors: ReadonlyArray<FlagDescriptor>,
	supplied: Supplied,
	routing: WizardRouting | undefined,
	commandLine: Array<string>,
	sectionName: string,
	colors: boolean,
) =>
	Effect.gen(function* () {
		const activeFlags = new Set(supplied.flags);
		const registryValues = [...(supplied.values.get("registry") ?? [])];
		let primary = resolvePrimary(routing, supplied.values.get("ecosystem"));
		yield* Console.log(renderSection(sectionName, "FLAGS", colors));
		for (const descriptor of descriptors) {
			if (activeFlags.has(descriptor.name)) continue;
			const registryOwners = registryOwnersFor(registryValues, primary, routing);
			if (
				conflictsWithSupplied(
					descriptor,
					activeFlags,
					supplied.flatFlags,
					primary,
					registryOwners,
				)
			) {
				continue;
			}
			const values = yield* promptDescriptorFlag(descriptor);
			if (values.length === 0) continue;
			activeFlags.add(descriptor.name);
			if (descriptor.name === "ecosystem") primary = resolvePrimary(routing, values);
			if (descriptor.name === "registry") registryValues.push(...values);
			commandLine.push(...flagTokens(descriptor.name, values));
		}
	});

const promptCompletionStep = (
	selected: Command.Command.Any,
	commandLine: Array<string>,
	trailing: ReadonlyArray<string>,
	supplied: Supplied,
	sectionName: string,
	colors: boolean,
	hasSubcommands: boolean,
) =>
	Effect.gen(function* () {
		const info = Completions.fromCommand(selected);
		const flags = info.flags.filter((flag) => !supplied.flags.has(flag.name));
		if (flags.length > 0) {
			yield* Console.log(renderSection(sectionName, "FLAGS", colors));
			for (const flag of flags) {
				commandLine.push(...(yield* promptCompletionFlag(flag)));
			}
			if (info.arguments.length > 0 || hasSubcommands) {
				yield* Console.log(
					renderCommandBlock(
						"Current command",
						combineArgs(commandLine, trailing),
						colors,
						MAGENTA,
					),
				);
			}
		}
		if (hasSubcommands) return;
		const argsToPrompt = remainingArguments(info.arguments, supplied.positionalCount);
		if (argsToPrompt.length === 0) return;
		yield* Console.log(renderSection(sectionName, "ARGUMENTS", colors));
		for (const arg of argsToPrompt) {
			commandLine.push(...(yield* promptCompletionArgument(arg)));
		}
	});

const promptSubcommandTree = (
	selected: Command.Command.Any,
	commandLine: Array<string>,
	trailing: ReadonlyArray<string>,
	supplied: Supplied,
	sectionName: string,
	colors: boolean,
): Effect.Effect<void, Terminal.QuitError, Prompt.Environment> =>
	Effect.gen(function* () {
		const subcommands = visibleSubcommandsOf(selected);
		const bundleFlags = flagsOf(selected);
		if (subcommands.length === 0 && bundleFlags.length > 0) {
			const routing = Context.get(selected.annotations, WizardRouting);
			return yield* promptBundleFlags(
				bundleFlags,
				supplied,
				routing,
				commandLine,
				sectionName,
				colors,
			);
		}
		yield* promptCompletionStep(
			selected,
			commandLine,
			trailing,
			supplied,
			sectionName,
			colors,
			subcommands.length > 0,
		);
		if (subcommands.length === 0) return;
		const child = yield* Prompt.run(
			Prompt.Select({ message: "Command", choices: subcommands.map(subcommandChoice) }),
		);
		yield* Console.log();
		commandLine.push(child.name);
		yield* Console.log(
			renderCommandBlock(
				"Current command",
				combineArgs(commandLine, trailing),
				colors,
				MAGENTA,
			),
		);
		const childFlags = new Set<string>();
		if (
			trailing.length > 0 &&
			visibleSubcommandsOf(child).length === 0 &&
			flagsOf(child).length > 0
		) {
			childFlags.add("spec");
		}
		yield* promptSubcommandTree(
			child,
			commandLine,
			trailing,
			{
				flags: childFlags,
				flatFlags: new Set(),
				values: new Map(),
				positionalCount: trailing.length,
			},
			child.name,
			colors,
		);
	});

/**
 * Interactive command wizard with strict count validation and deduplicated
 * input lists. Replaces Effect's built-in wizard for commands run via
 * `runCommand`.
 */
export const runWizard = (
	command: Command.Command.Any,
	options: {
		readonly commandPath: ReadonlyArray<string>;
		readonly args: ReadonlyArray<string>;
		readonly version: string;
	},
): Effect.Effect<WizardResult, Terminal.QuitError, Prompt.Environment> =>
	Effect.gen(function* () {
		const { colors } = yield* Prompt.Theme;
		const pathCommands = getCommandsAtPath(command, options.commandPath);
		const selected = pathCommands.at(-1) ?? command;
		const { before, trailing } = splitArgs(options.args);
		const commandLine = [command.name, ...before];
		const bundleFlags = flagsOf(selected);
		const isBundleLeaf = visibleSubcommandsOf(selected).length === 0 && bundleFlags.length > 0;
		const specs = isBundleLeaf
			? descriptorSpecs(bundleFlags)
			: completionSpecs(Completions.fromCommand(selected).flags);
		const supplied = collectSupplied(
			before,
			trailing,
			specs,
			isBundleLeaf,
			pathCommands.slice(1),
		);

		yield* Console.log(
			renderIntroduction(command.name, options.version, command.description, colors),
		);
		yield* Console.log(
			renderCommandBlock(
				"Current command",
				combineArgs(commandLine, trailing),
				colors,
				MAGENTA,
			),
		);

		const sectionName = selected === command ? "ROOT" : selected.name;
		yield* promptSubcommandTree(selected, commandLine, trailing, supplied, sectionName, colors);

		const finalArgs = combineArgs(commandLine, trailing);
		yield* Console.log(
			renderCommandBlock("Command ready", finalArgs, colors, CYAN_BRIGHT, GREEN),
		);

		const shouldRun = yield* Prompt.run(
			Prompt.Toggle({
				message: "Run this command?",
				initial: true,
				active: "yes",
				inactive: "no",
			}),
		);
		return { run: shouldRun, args: finalArgs };
	});
