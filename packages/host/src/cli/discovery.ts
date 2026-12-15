import { Argument, Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";

import { ErrorCode, ExitCode, failureDocument } from "./failure.js";
import type { settingsFor } from "./settings.js";
import { Tty } from "./tty.js";

function describe(
	{ entry, fields }: ReturnType<typeof settingsFor>["options"][number],
	experimental: readonly string[],
) {
	const {
		id,
		plugin: { metadata },
	} = entry;
	return {
		name: id,
		aliases: entry.aliases ?? [],
		implementation: metadata.id,
		version: metadata.version,
		description: metadata.description,
		kind: metadata.kind,
		capabilities: metadata.capabilities,
		harness: metadata.harness,
		experimental: experimental.includes(id),
		features: metadata.experimental.map((feature) => ({
			...feature,
			id: id + ":" + feature.id,
		})),
		options: fields.map(({ option, name, qualified, flat }) => ({
			...option,
			flag: "--" + qualified,
			...(flat || entry.registrySetting === option.name ? { alias: "--" + name } : {}),
		})),
		file: "--" + id + ":file",
		lockfile: "--" + id + ":lockfile",
		examples: metadata.examples.map((example) => id + ":" + example),
		documentation: metadata.documentation,
	};
}

const render = (entry: ReturnType<typeof describe>) =>
	[
		`${entry.name} (${entry.implementation}@${entry.version}, ${entry.kind})${entry.experimental ? " [experimental]" : ""}`,
		entry.description,
		`Aliases: ${entry.aliases.join(", ") || "none"}`,
		`Capabilities: ${entry.capabilities.join(", ") || "none"}`,
		`Shared settings: ${entry.harness.join(", ") || "none"}`,
		...entry.features.map((feature) => `Experimental: ${feature.id}`),
		`Inputs: ${entry.file}, ${entry.lockfile}`,
		...entry.options.map(
			(field) =>
				`  ${field.flag}${field.default === undefined ? "" : " (default " + JSON.stringify(field.default) + ")"}  ${field.description ?? ""}`,
		),
		...entry.examples.map((example) => "  " + example),
		...(entry.documentation ? [entry.documentation] : []),
	].join("\n");

export function discovery(
	surface: ReturnType<typeof settingsFor>,
	experimental: readonly string[],
) {
	const entries = surface.options.map((option) => describe(option, experimental));
	const jsonFlag = Flag.Boolean("json").pipe(
		Flag.withDefault(false),
		Flag.withDescription("Print JSON"),
	);
	const list = Command.make("list", { json: jsonFlag }, ({ json }) =>
		Tty.useSync((tty) =>
			tty.writeOut(
				(json ? JSON.stringify(entries) : entries.map(render).join("\n\n")) + "\n",
			),
		),
	);
	const show = Command.make(
		"show",
		{ name: Argument.String("registration"), json: jsonFlag },
		({ name, json }) =>
			Effect.gen(function* () {
				const tty = yield* Tty;
				const entry = entries.find(
					(item) => item.name === name || item.aliases.includes(name),
				);
				if (entry)
					return tty.writeOut((json ? JSON.stringify(entry) : render(entry)) + "\n");
				const message =
					"Unknown plugin. Choose " + entries.map((item) => item.name).join(" or ") + ".";
				tty.write(
					(json
						? failureDocument(
								{
									code: ErrorCode.InvalidValue,
									message,
									context: { flag: "plugin" },
								},
								[],
							)
						: message) + "\n",
				);
				tty.exit(ExitCode.Usage, "InputError");
			}),
	);
	return Command.make("plugin").pipe(
		Command.withDescription("Inspect the registered plugins"),
		Command.withSubcommands([list, show]),
	);
}
