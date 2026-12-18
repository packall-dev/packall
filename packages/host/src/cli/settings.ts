import { Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { prefixedEcosystemId } from "@packall/core";
import { Setting } from "@packall/plugin";
import type { FlagDescriptor, FlagDescriptors } from "./descriptors.js";
import { common } from "./flags.js";
import { InputError } from "./input/input-error.js";
import type { BundleCommandInput, EcosystemPlugin } from "./plugin.js";
import type { DiagnosticPolicy } from "./presenter.js";

export type FileInput = {
	readonly file?: string | undefined;
	readonly lockfile?: string | undefined;
};

function optionName(entry: EcosystemPlugin<FlagDescriptors, unknown>, option: Setting.Description) {
	return entry.registrySetting === option.name ? "registry" : option.option;
}

const scalarFlag = (
	name: string,
	type: Setting.Scalar["type"],
): Flag.Flag<string | number | boolean> => {
	switch (type) {
		case "boolean":
			return Flag.Boolean(name);
		case "integer":
			return Flag.Int(name);
		case "string":
			return Flag.String(name);
	}
};

function settingFlag(
	name: string,
	option: Setting.Description,
	descriptor?: FlagDescriptor,
): Flag.Flag<unknown> {
	const { hint, description } = option;
	const list = hint.type === "array";
	const scalar = option.path
		? Flag.File(name, { mustExist: true })
		: scalarFlag(name, list ? hint.items.type : hint.type);
	const flag: Flag.Flag<unknown> = list ? Flag.atLeast(scalar, 1) : scalar;
	return flag.pipe(
		descriptor ? common<unknown>(descriptor) : Flag.withDescription(description ?? option.name),
		Flag.optional,
		Flag.map(Option.getOrUndefined),
	);
}

type Field = {
	readonly option: Setting.Description;
	readonly name: string;
	readonly qualified: string;
	readonly flat: boolean;
};
type Registration = {
	readonly entry: EcosystemPlugin<FlagDescriptors, unknown>;
	readonly fields: readonly Field[];
};
type Owners = Map<string, Setting.Description>;
type Settings = {
	readonly descriptors: readonly FlagDescriptor[];
	readonly flags: Record<string, Flag.Flag<unknown>>;
	readonly diagnostics: DiagnosticPolicy;
	readonly options: readonly Registration[];
	readonly aliases: ReadonlyMap<string, Owners>;
	readonly names: ReadonlyMap<string, string>;
};

function aliasOwners(input: BundleCommandInput<unknown>, harness: readonly FlagDescriptor[]) {
	// Effect supplies the global flags. All other names come from the live parser descriptors.
	const reserved = new Set([
		"help",
		"h",
		"version",
		"v",
		"wizard",
		"completions",
		"log-level",
		"no-wizard",
		"no-version",
		"no-help",
	]);
	for (const { name, alias, type } of harness) {
		reserved.add(name);
		if (alias) reserved.add(alias);
		if (type._tag === "Boolean") reserved.add("no-" + name);
	}
	const aliases = new Map<string, Owners>();
	for (const entry of input.ecosystems) {
		for (const option of entry.plugin.metadata.options) {
			const name = optionName(entry, option);
			if (takesBoolean(option)) reserved.add("no-" + name);
			const owners = aliases.get(name) ?? new Map<string, Setting.Description>();
			owners.set(entry.id, option);
			aliases.set(name, owners);
		}
	}
	for (const name of reserved) aliases.delete(name);
	return aliases;
}

function takesBoolean(option: Setting.Description) {
	const hint = option.hint;
	return (hint.type === "array" ? hint.items : hint).type === "boolean";
}

function aliasFlag(name: string, owners: Owners) {
	const options = [...owners.values()];
	const first = options[0];
	if (!first) throw new TypeError("A flag needs an owner");
	if (owners.size === 1) return settingFlag(name, first);
	if (options.every(takesBoolean)) {
		return Flag.Boolean(name).pipe(
			Flag.map(String),
			Flag.atLeast(1),
			Flag.optional,
			Flag.map(Option.getOrUndefined),
		);
	}
	// Effect consumes tokens before decoding -e. A switch cannot also consume
	// a following value without swallowing a positional spec.
	if (options.some(takesBoolean)) return undefined;
	// Retain values in argv order for the selected registration's parser.
	return Flag.String(name).pipe(Flag.atLeast(1), Flag.optional, Flag.map(Option.getOrUndefined));
}

function ambiguousAlias(name: string, owners: Owners) {
	const alternatives = [...owners.keys()].map((id) => "--" + id + ":" + name);
	return Flag.Boolean(name).pipe(
		Flag.filter(
			() => false,
			() => `Ambiguous --${name}. Use ${alternatives.join(" or ")}.`,
		),
		Flag.optional,
	);
}

function optionType({ hint, path, default: value }: Setting.Description): FlagDescriptor["type"] {
	if (path)
		return hint.type === "array"
			? { _tag: "FileList", mustExist: true }
			: { _tag: "File", mustExist: true };
	switch (hint.type) {
		case "array":
			if (hint.items.type === "integer") return { _tag: "IntegerList" };
			if (hint.items.type === "boolean") return { _tag: "BooleanList" };
			return { _tag: "TextList" };
		case "boolean":
			return { _tag: "Boolean", default: typeof value === "boolean" ? value : undefined };
		case "integer":
			return { _tag: "Integer", default: typeof value === "number" ? value : undefined };
		case "string":
			return { _tag: "Text", default: typeof value === "string" ? value : undefined };
	}
}

function settingDescriptor(
	entry: Registration["entry"],
	option: Setting.Description,
	name: string,
): FlagDescriptor {
	const control = Object.values(entry.descriptors).find((d) => d.name === name);
	return {
		name: entry.id + ":" + name,
		ecosystem: entry.id,
		group:
			control?.group ??
			option.group ??
			(entry.registrySetting === option.name
				? Setting.Group.Registry
				: Setting.Group.Selection),
		description: control?.description ?? option.description ?? option.name,
		metavar: control?.metavar,
		type: optionType(option),
	};
}

function validateRegistry({ id, registrySetting, plugin }: Registration["entry"]) {
	if (registrySetting === undefined) return;
	const option = plugin.metadata.options.find((item) => item.name === registrySetting);
	if (
		!option ||
		option.secret ||
		option.path ||
		option.hint.type !== "array" ||
		option.hint.items.type !== "string"
	)
		throw new TypeError(
			`${id}.${registrySetting} must be a non-secret string list without path resolution to serve as --registry`,
		);
}

export function settingsFor(
	input: BundleCommandInput<unknown>,
	harness: readonly FlagDescriptor[],
	names: ReadonlyMap<string, string>,
): Settings {
	const flags: Record<string, Flag.Flag<unknown>> = Object.create(null);
	const descriptors: FlagDescriptor[] = [];
	// Overrides appear in public diagnostics and are always parsed as a repeated string.
	for (const entry of input.ecosystems) validateRegistry(entry);
	const aliases = aliasOwners(input, harness);
	const secrets = new Set<string>();
	for (const [name, owners] of aliases) {
		// Parsing can fail before the command knows which registration owns a flat flag.
		if ([...owners.values()].some((option) => option.secret)) secrets.add(name);
		const parser = aliasFlag(name, owners);
		if (!parser) aliases.delete(name);
		flags[name] = Flag.withHidden(parser ?? ambiguousAlias(name, owners));
	}
	const files = new Set(["file", "spec-file", "specs-file"]);
	const options = input.ecosystems.map((entry) => {
		const { id } = entry;
		const file = {
			name: id + ":file",
			metavar: "PATH",
			description: `Read a ${entry.help.name} manifest, input file or lockfile`,
			ecosystem: id,
			group: Setting.Group.Input,
			type: { _tag: "File", mustExist: true },
		} as const;
		const lockfile = {
			name: id + ":lockfile",
			metavar: "MODE",
			description: `Pin ${entry.help.manifest} with detect, off, a format or a path`,
			ecosystem: id,
			group: Setting.Group.Input,
			type: { _tag: "Text", default: "detect" },
		} as const;
		descriptors.push(file, lockfile);
		flags[file.name] = Flag.File(file.name, { mustExist: file.type.mustExist }).pipe(
			common<string>(file),
			Flag.optional,
			Flag.map(Option.getOrUndefined),
		);
		files.add(file.name);
		flags[lockfile.name] = Flag.String(lockfile.name).pipe(
			common<string>(lockfile),
			Flag.optional,
			Flag.map(Option.getOrUndefined),
		);
		const fields = entry.plugin.metadata.options.map((option) => {
			const name = optionName(entry, option);
			const descriptor = settingDescriptor(entry, option, name);
			const qualified = descriptor.name;
			descriptors.push(descriptor);
			if (Object.hasOwn(flags, qualified))
				throw new TypeError(`Duplicate option --${qualified}`);
			flags[qualified] = settingFlag(qualified, option, descriptor);
			const flat = aliases.has(name);
			if (option.secret) secrets.add(qualified);
			if (option.path) {
				files.add(qualified);
				if (flat) files.add(name);
			}
			return { option, name, qualified, flat };
		});
		return { entry, fields };
	});
	// A qualified boolean also owns its negative, even if the registration
	// whose name starts with "no-" was declared first.
	for (const { name, type } of descriptors) {
		if (
			(type._tag === "Boolean" || type._tag === "BooleanList") &&
			Object.hasOwn(flags, "no-" + name)
		)
			throw new TypeError(`--no-${name} conflicts with the negative spelling of --${name}.`);
	}
	return { flags, diagnostics: { files, secrets }, options, aliases, descriptors, names };
}

type Parsed = {
	readonly settings: Readonly<Record<string, unknown>>;
	readonly registry: readonly string[];
	readonly file: Option.Option<string>;
	readonly lockfile: Option.Option<string>;
};

const pick = (name: string, qualified: string, flat: unknown, scoped: unknown) => {
	if (flat !== undefined && scoped !== undefined)
		throw new InputError(`Choose either --${name} or --${qualified} for the same setting.`);
	return scoped ?? flat;
};

function fileInput(parsed: Parsed, id: string, selected: boolean): FileInput {
	const read = (name: "file" | "lockfile") => {
		const key = id + ":" + name;
		const value = pick(
			name,
			key,
			selected ? Option.getOrUndefined(parsed[name]) : undefined,
			parsed.settings[key],
		);
		return typeof value === "string" ? value : undefined;
	};
	const file = read("file");
	const lockfile = read("lockfile");
	if (lockfile !== undefined && !file)
		throw new InputError(`--${id}:lockfile needs --${id}:file.`);
	return { file, lockfile };
}

function registriesByOwner(surface: Settings, parsed: Parsed, primary: string) {
	const registries = new Map<string, string[]>();
	const registry: Array<{ id: string; value: string }> = [];
	for (const value of parsed.registry) {
		const prefix = prefixedEcosystemId(value, (key) => surface.names.has(key));
		const id = prefix === undefined ? primary : (surface.names.get(prefix) ?? primary);
		const values = registries.get(id) ?? [];
		values.push(prefix === undefined ? value : value.slice(prefix.length + 1));
		registries.set(id, values);
		registry.push({ id, value });
	}
	return { registries, registry };
}

function selectedAliases(surface: Settings, parsed: Parsed, primary: string) {
	return Effect.gen(function* () {
		const values: Record<string, unknown> = Object.create(null);
		for (const [name, owners] of surface.aliases) {
			const raw = parsed.settings[name];
			if (raw === undefined) continue;
			const option = owners.get(primary);
			if (!option)
				return yield* Effect.fail(
					new InputError(
						`--${name} does not belong to ${primary}. Use --${owners.keys().next().value}:${name} or select that ecosystem with -e.`,
					),
				);
			if (owners.size === 1) {
				values[name] = raw;
				continue;
			}
			const [, value] = yield* settingFlag(name, option)
				.parse({ flags: { [name]: Array.isArray(raw) ? raw : [] }, arguments: [] })
				.pipe(
					Effect.mapError(
						() =>
							new InputError(
								`Invalid --${name} for ${primary}. See --${primary}:${name}.`,
							),
					),
				);
			values[name] = value;
		}
		return values;
	});
}

type EchoSetting = {
	readonly key: string;
	readonly qualified: string;
	readonly value: unknown;
	readonly path?: boolean | undefined;
};

function projectFlags(
	{ entry, fields }: Registration,
	parsed: Parsed,
	aliases: Readonly<Record<string, unknown>> | undefined,
	registries: readonly string[] | undefined,
) {
	const { id } = entry;
	if (registries && !entry.registrySetting)
		throw new InputError(`${id} has no registry setting.`);
	const source = fileInput(parsed, id, aliases !== undefined);
	const settings: Record<string, unknown> = Object.create(null);
	const echo: EchoSetting[] = [];
	const registry: Array<{ id: string; value: string }> = [];
	for (const { option, name, qualified, flat } of fields) {
		const registryOption = entry.registrySetting === option.name;
		const alias = registryOption ? registries : aliases?.[name];
		const scoped = parsed.settings[qualified];
		const value = pick(name, qualified, alias, scoped);
		if (value === undefined) continue;
		settings[option.name] = value;
		if (registryOption) {
			if (Array.isArray(scoped))
				for (const url of scoped) registry.push({ id, value: id + ":" + url });
		} else if (!option.secret) {
			echo.push({
				key: aliases && flat ? name : qualified,
				qualified,
				value,
				path: option.path,
			});
		}
	}
	return { source, settings, echo, registry };
}

export const routeFlags = (surface: Settings, parsed: Parsed, primary: string) =>
	Effect.gen(function* () {
		const aliases = yield* selectedAliases(surface, parsed, primary);
		const { registries, registry } = registriesByOwner(surface, parsed, primary);
		const plugins: Record<string, Record<string, unknown>> = Object.create(null);
		const files = new Map<string, FileInput>();

		const echo: EchoSetting[] = [];
		for (const registration of surface.options) {
			const { id } = registration.entry;
			const own = yield* Effect.try({
				try: () =>
					projectFlags(
						registration,
						parsed,
						id === primary ? aliases : undefined,
						registries.get(id),
					),
				catch: (error) =>
					error instanceof InputError
						? error
						: new InputError("Invalid plugin arguments"),
			});
			plugins[id] = own.settings;
			if (own.source.file !== undefined) files.set(id, own.source);
			registry.push(...own.registry);
			echo.push(...own.echo);
		}
		return { plugins, files, registry, echo, primary };
	});
