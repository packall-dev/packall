import type { Command } from "effect/cli";
import { Completions, Prompt } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import type * as Terminal from "effect/Terminal";

import { flagsOf } from "./command.js";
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

const BOOLEAN_LITERALS = new Set(["true", "false", "yes", "no", "on", "off", "1", "0", "y", "n"]);

type FlagSpec = {
	readonly name: string;
	readonly aliases: ReadonlyArray<string>;
	readonly isBoolean: boolean;
	readonly flatAlias?: string | undefined;
};

type FlagLookup = {
	readonly byLong: ReadonlyMap<string, FlagSpec>;
	readonly byShort: ReadonlyMap<string, FlagSpec>;
};

type Supplied = {
	readonly flags: ReadonlySet<string>;
	readonly positionalCount: number;
};

type PrefixParts = {
	readonly subcommandArgs: ReadonlyArray<string>;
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
	token !== undefined && BOOLEAN_LITERALS.has(token.toLowerCase());

export const stripWizardArgs = (args: ReadonlyArray<string>): Array<string> => {
	const out: Array<string> = [];
	for (let i = 0; i < args.length; i += 1) {
		const arg = args[i];
		if (arg === undefined) continue;
		if (arg === "--") {
			out.push(...args.slice(i));
			break;
		}
		if (arg === "--wizard" || arg === "--no-wizard") {
			if (isBooleanLiteral(args[i + 1])) i += 1;
			continue;
		}
		if (arg.startsWith("--wizard=") || arg.startsWith("--no-wizard=")) continue;
		out.push(arg);
	}
	return out;
};

const splitPrefix = (
	commandPath: ReadonlyArray<string>,
	rawArgs: ReadonlyArray<string>,
): PrefixParts => {
	const cleaned = stripWizardArgs(rawArgs);
	let offset = 0;
	for (const segment of commandPath.slice(1)) {
		if (cleaned[offset] !== segment) break;
		offset += 1;
	}
	const rest = cleaned.slice(offset);
	const separator = rest.indexOf("--");
	if (separator === -1) {
		return { subcommandArgs: cleaned.slice(0, offset), before: rest, trailing: [] };
	}
	return {
		subcommandArgs: cleaned.slice(0, offset),
		before: rest.slice(0, separator),
		trailing: rest.slice(separator + 1),
	};
};

const registerLongName = (map: Map<string, FlagSpec>, name: string, spec: FlagSpec): void => {
	map.set(name, spec);
	if (spec.isBoolean) map.set(`no-${name}`, spec);
};

const buildFlagLookup = (specs: ReadonlyArray<FlagSpec>): FlagLookup => {
	const byLong = new Map<string, FlagSpec>();
	const byShort = new Map<string, FlagSpec>();
	for (const spec of specs) {
		registerLongName(byLong, spec.name, spec);
		for (const alias of spec.aliases) {
			if (alias.length === 1) byShort.set(alias, spec);
			else registerLongName(byLong, alias, spec);
		}
	}
	for (const spec of specs) {
		if (spec.flatAlias !== undefined && !byLong.has(spec.flatAlias)) {
			registerLongName(byLong, spec.flatAlias, spec);
		}
	}
	return { byLong, byShort };
};

const consumesNextValue = (
	matched: FlagSpec,
	hasInlineValue: boolean,
	negated: boolean,
	nextToken: string | undefined,
): boolean => {
	if (hasInlineValue) return false;
	if (!matched.isBoolean) return true;
	return !negated && isBooleanLiteral(nextToken);
};

const consumeLongFlag = (
	token: string,
	nextToken: string | undefined,
	lookup: FlagLookup,
	flags: Set<string>,
): number => {
	const eq = token.indexOf("=");
	const name = eq === -1 ? token.slice(2) : token.slice(2, eq);
	const matched = lookup.byLong.get(name);
	if (matched === undefined) return 0;
	flags.add(matched.name);
	return consumesNextValue(matched, eq !== -1, name.startsWith("no-"), nextToken) ? 1 : 0;
};

const consumeShortCluster = (
	token: string,
	nextToken: string | undefined,
	lookup: FlagLookup,
	flags: Set<string>,
): number => {
	const eq = token.indexOf("=");
	const cluster = eq === -1 ? token.slice(1) : token.slice(1, eq);
	let last: FlagSpec | undefined;
	for (const ch of cluster) {
		const matched = lookup.byShort.get(ch);
		if (matched !== undefined) flags.add(matched.name);
		last = matched;
	}
	if (last === undefined) return 0;
	return consumesNextValue(last, eq !== -1, false, nextToken) ? 1 : 0;
};

const collectSupplied = (
	before: ReadonlyArray<string>,
	trailing: ReadonlyArray<string>,
	specs: ReadonlyArray<FlagSpec>,
	positionalMapsToSpec: boolean,
): Supplied => {
	const lookup = buildFlagLookup(specs);
	const flags = new Set<string>();
	let positionalCount = trailing.length;

	for (let i = 0; i < before.length; i += 1) {
		const token = before[i];
		if (token === undefined) continue;
		if (token.startsWith("--") && token.length > 2) {
			i += consumeLongFlag(token, before[i + 1], lookup, flags);
		} else if (token.startsWith("-") && token.length > 1) {
			i += consumeShortCluster(token, before[i + 1], lookup, flags);
		} else {
			positionalCount += 1;
		}
	}

	if (positionalMapsToSpec && positionalCount > 0) flags.add("spec");
	return { flags, positionalCount };
};

const getCommandAtPath = (
	command: Command.Command.Any,
	commandPath: ReadonlyArray<string>,
): Command.Command.Any => {
	let current = command;
	for (const name of commandPath.slice(1)) {
		const child = current.subcommands
			.flatMap((group) => group.commands)
			.find((candidate) => candidate.name === name || candidate.alias === name);
		if (child === undefined) break;
		current = child;
	}
	return current;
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
		return flagTokens(descriptor.name, values);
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

const promptBundleFlags = (
	descriptors: ReadonlyArray<FlagDescriptor>,
	supplied: Supplied,
	commandLine: Array<string>,
	sectionName: string,
	colors: boolean,
) =>
	Effect.gen(function* () {
		yield* Console.log(renderSection(sectionName, "FLAGS", colors));
		for (const descriptor of descriptors) {
			if (supplied.flags.has(descriptor.name)) continue;
			commandLine.push(...(yield* promptDescriptorFlag(descriptor)));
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
			return yield* promptBundleFlags(
				bundleFlags,
				supplied,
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
		yield* promptSubcommandTree(
			child,
			commandLine,
			trailing,
			{ flags: new Set(), positionalCount: 0 },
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
		const selected = getCommandAtPath(command, options.commandPath);
		const { subcommandArgs, before, trailing } = splitPrefix(options.commandPath, options.args);
		const commandLine = [command.name, ...subcommandArgs, ...before];
		const bundleFlags = flagsOf(selected);
		const isBundleLeaf = visibleSubcommandsOf(selected).length === 0 && bundleFlags.length > 0;
		const specs = isBundleLeaf
			? descriptorSpecs(bundleFlags)
			: completionSpecs(Completions.fromCommand(selected).flags);
		const supplied = collectSupplied(before, trailing, specs, isBundleLeaf);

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
