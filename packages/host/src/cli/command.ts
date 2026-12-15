import { Command, Flag } from "effect/cli";
import * as Context from "effect/Context";
import type * as Digest from "effect/crypto/Digest";
import * as Option from "effect/Option";

import type { Archiver } from "@packall/core";
import { make } from "../host.js";
import { inspection } from "../inspection.js";
import {
	ecosystemDescriptor,
	experimentalDescriptorsFor,
	sharedDescriptorsFor,
	specsDescriptorFor,
} from "./descriptors.js";
import { discovery } from "./discovery.js";
import { choiceFlag, experimentalFlagsFor, sharedFlagsFor, specsArgumentFor } from "./flags.js";
import { commandDescription } from "./help.js";
import type { BundleCommandInput, RequirementsOf } from "./plugin.js";
import { gatedEcosystems, helpOf, invokedExperimental } from "./plugin.js";
import { FileFlags } from "./presenter.js";
import { run } from "./run.js";
import { settingsFor } from "./settings.js";
import type { Tty } from "./tty.js";

export const ToolVersion = Context.Reference<string>("@packall/host/ToolVersion", {
	defaultValue: () => "unknown",
});

export type Surface = {
	readonly host: ReturnType<typeof make>;
	readonly settings: ReturnType<typeof settingsFor>;
	readonly evaluate: ReturnType<typeof inspection>;
};
function commandFlags(input: BundleCommandInput<unknown>) {
	const gated = gatedEcosystems(input);
	const experimental = new Set([...gated, ...invokedExperimental(input)]);
	const host: ReturnType<typeof make> = make({
		toolVersion: input.toolVersion,
		default: input.default ?? input.ecosystems[0].id,
		plugins: input.ecosystems.map(
			({ id, plugin, aliases }) =>
				[
					id,
					plugin,
					{ aliases: aliases ?? [], experimental: experimental.has(id) },
				] as const,
		),
	});
	const help = helpOf(input);
	const shared = sharedDescriptorsFor(help);
	const settings = settingsFor(input, shared);
	const flags = {
		specs: specsArgumentFor(specsDescriptorFor(help)),
		...sharedFlagsFor(shared),
		settings: settings.flags,
		config: Flag.String("config").pipe(
			Flag.withDescription("Read only this configuration file"),
			Flag.optional,
		),
		noConfig: Flag.Boolean("no-config").pipe(
			Flag.withDescription("Skip user and project configuration"),
			Flag.withDefault(false),
		),
	};
	const ids = host.registrations.flatMap((entry) => [entry.name, ...entry.aliases]);
	const mixed = {
		ecosystem: choiceFlag(ecosystemDescriptor(ids, help)),
		...experimentalFlagsFor(experimentalDescriptorsFor(gated)),
		experimentalPolicy: Flag.Literals("experimental-policy", ["warn", "deny"]).pipe(
			Flag.withDescription("Warn once per unapproved feature (default), or deny its use"),
			Flag.optional,
		),
	};
	const evaluate = inspection(
		host.registrations,
		host.default,
		host.experimentalFeatures,
		host.experimentalPolicy,
	);
	const surface: Surface = { host, settings, evaluate };
	return { surface, help, flags, mixed };
}

type Flags = ReturnType<typeof commandFlags>;
export type Parsed = Command.Command.Config.Infer<Flags["flags"] & Flags["mixed"]>;

/**
 * Builds an Effect command from registered engines. Supply the composing
 * application's version for both `--version` and the bundle manifest.
 * @since next
 */
export const makeBundleCommand = <const Input extends BundleCommandInput<unknown>>(
	input: Input & BundleCommandInput<RequirementsOf<Input>>,
) => {
	const { surface, help, flags, mixed } = commandFlags(input);
	const describe = Command.withDescription(
		commandDescription(help) +
			(input.default === undefined
				? " Flat options target this ecosystem."
				: ` ${input.name} [flags] <spec...> is shorthand for ${input.name} pack. Use pack for a package named pack or plugin. Flat plugin options target the default selected by -e. --prod and --platform are shared.`),
	);
	const files = Command.annotate(FileFlags, surface.settings.files);
	const version = Command.annotate(ToolVersion, input.toolVersion);
	const handle = (parsed: Parsed) => run<RequirementsOf<Input>>(parsed, input, surface);
	if (input.default === undefined) {
		return Command.make(input.name, flags, (parsed) =>
			handle({
				...parsed,
				ecosystem: Option.some(input.ecosystems[0].id),
				experimental: [],
				experimentalStrict: false,
				experimentalPolicy: Option.none(),
			}),
		).pipe(describe, files, version);
	}
	const options = { ...mixed, ...flags };
	const pack = Command.make("pack", options, handle).pipe(describe, files);
	return Command.make(input.name, options, handle).pipe(
		describe,
		files,
		version,
		Command.withSubcommands([pack, discovery(surface.settings, gatedEcosystems(input))]),
	);
};

/** @since next */
export type BundleCommand<Requirements = never> = Command.Command<
	string,
	Parsed,
	{},
	never,
	Requirements | Tty | Command.Environment | Archiver | Digest.Digest
>;
