import { Command } from "effect/cli";
import * as Context from "effect/Context";
import type * as Digest from "effect/crypto/Digest";
import * as Option from "effect/Option";

import type { Archiver } from "@packall/core";
import { make } from "../host.js";
import { inspection, registrationNames } from "../inspection.js";
import {
	configDescriptors,
	policyDescriptor,
	type FlagDescriptor,
	ecosystemDescriptor,
	experimentalDescriptorsFor,
	sharedDescriptorsFor,
	specsDescriptorFor,
} from "./descriptors.js";
import { discovery } from "./discovery.js";
import {
	configurationFlags,
	choiceFlag,
	experimentalFlagsFor,
	sharedFlagsFor,
	specsArgumentFor,
} from "./flags.js";
import { commandDescription } from "./help.js";
import type { BundleCommandInput, RequirementsOf } from "./plugin.js";
import { experimentalCatalog, helpOf, invokedExperimental } from "./plugin.js";
import { FlagDiagnostics } from "./presenter.js";
import { run } from "./run.js";
import { settingsFor } from "./settings.js";
import { Tty } from "./tty.js";

export const ToolVersion = Context.Reference<string>("@packall/host/ToolVersion", {
	defaultValue: () => "unknown",
});

const VisibleFlags = Context.Reference<readonly FlagDescriptor[]>("@packall/host/VisibleFlags", {
	defaultValue: () => [],
});

/**
 * The visible bundle flags, including qualified plugin settings, in parser order.
 * @since next
 */
export const flagsOf = (command: Pick<BundleCommand<unknown>, "annotations">) =>
	Context.get(command.annotations, VisibleFlags);

export type Surface = {
	readonly host: ReturnType<typeof make>;
	readonly gated: readonly string[];
	readonly features: readonly string[];
	readonly settings: ReturnType<typeof settingsFor>;
	readonly evaluate: ReturnType<typeof inspection>;
};
function commandFlags(input: BundleCommandInput<unknown>) {
	const { gated, features } = experimentalCatalog(input);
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
	const names = registrationNames(host.registrations);
	const ecosystem = ecosystemDescriptor([...names.keys()], help);
	const approvals = experimentalDescriptorsFor(features);
	const selectors = [ecosystem, ...Object.values(approvals), policyDescriptor];
	const harness = Object.values(shared);
	const config = Object.values(configDescriptors);
	// A fixed command's companion replays these settings alongside its own selectors.
	const reserved = input.default !== undefined || input.companion !== undefined ? selectors : [];
	const settings = settingsFor(input, [...reserved, ...harness, ...config], names);
	const flags = {
		specs: specsArgumentFor(specsDescriptorFor(help)),
		...sharedFlagsFor(shared),
		settings: settings.flags,
		...configurationFlags(),
	};
	const mixed = {
		ecosystem: choiceFlag(ecosystem),
		...experimentalFlagsFor(approvals),
		experimentalPolicy: choiceFlag(policyDescriptor),
	};
	const descriptors = [...harness, ...settings.descriptors, ...config];
	if (input.default !== undefined) descriptors.unshift(...selectors);
	const evaluate = inspection(
		host.registrations,
		host.default,
		host.experimentalFeatures,
		host.experimentalPolicy,
	);
	const surface: Surface = { host, settings, evaluate, gated, features };
	return { surface, help, flags, mixed, descriptors };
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
	const { surface, help, flags, mixed, descriptors } = commandFlags(input);
	const describe = Command.withDescription(
		commandDescription(help) +
			(input.default === undefined
				? " Flat options target this ecosystem."
				: ` ${input.name} [flags] <spec...> is shorthand for ${input.name} pack. Use pack for a package named pack, plugin or config. Flat plugin options target the default selected by -e. --prod and --platform are shared.`),
	);
	const diagnostics = Command.annotate(FlagDiagnostics, surface.settings.diagnostics);
	const metadata = Command.annotate(VisibleFlags, descriptors);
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
		).pipe(describe, diagnostics, metadata, version);
	}
	const options = { ...mixed, ...flags };
	const pack = Command.make("pack", options, handle).pipe(describe, diagnostics, metadata);
	const schema = Command.make("schema", {}, () =>
		Tty.useSync((tty) =>
			tty.writeOut(JSON.stringify(surface.host.configSchema(), null, 2) + "\n"),
		),
	).pipe(Command.withDescription("Print the JSON Schema for this command's configuration"));
	const config = Command.make("config").pipe(
		Command.withDescription("Inspect configuration"),
		Command.withSubcommands([schema]),
	);
	return Command.make(input.name, options, handle).pipe(
		describe,
		diagnostics,
		metadata,
		version,
		Command.withSubcommands([pack, discovery(surface.settings, surface.gated), config]),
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
