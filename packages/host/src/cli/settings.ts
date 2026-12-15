import { Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { prefixedEcosystemId } from "@packall/core";
import type { Setting } from "@packall/plugin";
import type { FlagDescriptors } from "./descriptors.js";
import { InputError } from "./input/input-error.js";
import type { BundleCommandInput, EcosystemPlugin } from "./plugin.js";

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

function settingFlag(name: string, option: Setting.Description): Flag.Flag<unknown> {
	const { hint, description } = option;
	const list = hint.type === "array";
	const scalar = option.path
		? Flag.File(name, { mustExist: true })
		: scalarFlag(name, list ? hint.items.type : hint.type);
	const flag: Flag.Flag<unknown> = list ? Flag.atLeast(scalar, 1) : scalar;
	return flag.pipe(
		Flag.withDescription(description ?? option.name),
		Flag.optional,
		Flag.map(Option.getOrUndefined),
	);
}

type Settings = {
	readonly flags: Record<string, Flag.Flag<unknown>>;
	readonly files: ReadonlySet<string>;
	readonly options: ReadonlyArray<{
		readonly entry: EcosystemPlugin<FlagDescriptors, unknown>;
		readonly fields: ReadonlyArray<{
			readonly option: Setting.Description;
			readonly name: string;
			readonly qualified: string;
			readonly flat: boolean;
		}>;
	}>;
	readonly aliases: ReadonlyMap<string, readonly string[]>;
};

export function settingsFor(input: BundleCommandInput<unknown>, shared: FlagDescriptors): Settings {
	const reserved = new Set([
		"help",
		"version",
		"wizard",
		"completions",
		"config",
		"no-config",
		"ecosystem",
		"experimental",
		"experimental-policy",
		"experimental-strict",
		...Object.values(shared).flatMap((d) => [d.name, d.alias]),
	]);
	const flags: Record<string, Flag.Flag<unknown>> = Object.create(null);
	const aliases = new Map<string, string[]>();
	const files = new Set(["file", "spec-file", "specs-file"]);
	const options = input.ecosystems.map((entry) => {
		const { id } = entry;
		flags[id + ":file"] = Flag.File(id + ":file", { mustExist: true }).pipe(
			Flag.withDescription(`Read a ${entry.help.name} manifest, input file or lockfile`),
			Flag.optional,
			Flag.map(Option.getOrUndefined),
		);
		files.add(id + ":file");
		flags[id + ":lockfile"] = Flag.String(id + ":lockfile").pipe(
			Flag.withDescription(`Pin ${entry.help.manifest} with detect, off, a format or a path`),
			Flag.optional,
			Flag.map(Option.getOrUndefined),
		);
		const fields = entry.plugin.metadata.options.map((option) => {
			const name = optionName(entry, option);
			const qualified = id + ":" + name;
			if (Object.hasOwn(flags, qualified))
				throw new TypeError(`Duplicate option --${qualified}`);
			flags[qualified] = settingFlag(qualified, option);
			const flat = !reserved.has(name);
			if (flat) {
				const owners = aliases.get(name) ?? [];
				owners.push(id);
				aliases.set(name, owners);
				flags[name] ??= Flag.withHidden(settingFlag(name, option));
			}
			if (option.path) {
				files.add(qualified);
				if (flat) files.add(name);
			}
			return { option, name, qualified, flat };
		});
		return { entry, fields };
	});
	return { flags, files, options, aliases };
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
	return { file: read("file"), lockfile: read("lockfile") };
}

function registriesByOwner(surface: Settings, parsed: Parsed, primary: string) {
	const registries = new Map<string, string[]>();
	for (const value of parsed.registry) {
		const prefix = prefixedEcosystemId(
			value,
			(key) =>
				!value.startsWith(key + "://") &&
				surface.options.some(
					({ entry }) => entry.id === key || entry.aliases?.includes(key),
				),
		);
		const id =
			surface.options.find(
				({ entry }) =>
					prefix !== undefined &&
					(entry.id === prefix || entry.aliases?.includes(prefix)),
			)?.entry.id ?? primary;
		const values = registries.get(id) ?? [];
		values.push(prefix === undefined ? value : value.slice(prefix.length + 1));
		registries.set(id, values);
	}
	return registries;
}

function checkAliases(surface: Settings, parsed: Parsed, primary: string) {
	for (const [name, owners] of surface.aliases) {
		if (parsed.settings[name] !== undefined && !owners.includes(primary))
			throw new InputError(
				`--${name} does not belong to ${primary}. Use --${owners[0]}:${name} or select that ecosystem with -e.`,
			);
	}
}

export const routeFlags = (
	surface: ReturnType<typeof settingsFor>,
	parsed: Parsed,
	primary: string,
) =>
	Effect.try({
		try: () => {
			const plugins: Record<string, Record<string, unknown>> = Object.create(null);
			const files = new Map<string, FileInput>();
			const registries = registriesByOwner(surface, parsed, primary);
			checkAliases(surface, parsed, primary);
			const registry = [...parsed.registry];
			for (const { entry, fields } of surface.options) {
				const { id } = entry;
				const selected = id === primary;
				const own: Record<string, unknown> = Object.create(null);
				const source = fileInput(parsed, id, selected);
				if (source.file !== undefined) files.set(id, source);
				if (source.lockfile !== undefined && !source.file)
					throw new InputError(`--${id}:lockfile needs --${id}:file.`);
				for (const { option, name, qualified, flat } of fields) {
					const alias =
						name === "registry"
							? registries.get(id)
							: selected && flat
								? parsed.settings[name]
								: undefined;
					const scoped = parsed.settings[qualified];
					const value = pick(name, qualified, alias, scoped);
					if (value !== undefined) own[option.name] = value;
					if (name === "registry" && Array.isArray(scoped))
						for (const url of scoped) registry.push(id + ":" + url);
				}
				if (registries.has(id) && !entry.registrySetting)
					throw new InputError(`${id} has no registry setting.`);
				plugins[id] = own;
			}
			return { plugins, files, registry };
		},
		catch: (error) =>
			error instanceof InputError ? error : new InputError("Invalid plugin arguments"),
	});
