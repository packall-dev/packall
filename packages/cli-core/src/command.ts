import { Command } from "effect/cli";
import * as Option from "effect/Option";

import { toConfig } from "./config.js";
import type { FlagDescriptors } from "./descriptors.js";
import {
	ecosystemDescriptor,
	experimentalDescriptorsFor,
	sharedDescriptorsFor,
	SPECS_KEY,
	specsDescriptorFor,
} from "./descriptors.js";
import {
	choiceFlag,
	experimentalFlagsFor,
	flagFor,
	sharedFlagsFor,
	specsArgumentFor,
} from "./flags.js";
import { commandDescription } from "./help.js";
import type { BundleCommandInput, RequirementsOf } from "./plugin.js";
import { descriptorsFor, gatedEcosystems, helpOf, ownedDescriptors } from "./plugin.js";
import { FileFlags } from "./presenter.js";
import { run } from "./run.js";

/**
 * `flags` with its keys in the order of `order`, which is the order `--help`
 * lists them in.
 */
const inOrder = <Flags extends Readonly<Record<string, unknown>>>(
	flags: Flags,
	order: ReadonlyArray<string>,
): Flags =>
	// oxlint-disable-next-line typescript/consistent-type-assertions -- `Object.fromEntries` widens to an index signature. Without the cast the handler loses the type of every flag.
	Object.fromEntries(order.map((key) => [key, flags[key]])) as Flags;

/**
 * Builds a bundling command that answers to `input.name` and bundles from the
 * ecosystems `input.ecosystems` bring: its flags are the shared ones and each
 * plugin's own, and it requires every service any of the plugins does.
 *
 * Throws when `input.default` names no plugin, when two flags share a name,
 * or when a plugin's flag takes a key the command keeps for itself.
 */
export const makeBundleCommand = <const Input extends BundleCommandInput<unknown>>(
	// The second half says what `Input` already is, with the plugins' services
	// as one union. TypeScript infers that union from no parameter of its own.
	input: Input & BundleCommandInput<RequirementsOf<Input>>,
) => {
	const descriptors: FlagDescriptors = descriptorsFor(input);
	const order = [SPECS_KEY, ...Object.keys(descriptors)];
	const fileFlags = new Set(
		Object.values(descriptors).flatMap(({ name, type }) =>
			type._tag === "File" || type._tag === "FileList" ? name : [],
		),
	);
	const annotateFiles = Command.annotate(FileFlags, fileFlags);
	const owned = ownedDescriptors(input);
	const ownedKeys = Object.keys(owned);
	const ownedFlags = Object.fromEntries(
		Object.entries(owned).map(([key, descriptor]) => [key, flagFor(descriptor)]),
	);
	const help = helpOf(input);
	const flags = {
		...ownedFlags,
		[SPECS_KEY]: specsArgumentFor(specsDescriptorFor(help)),
		...sharedFlagsFor(sharedDescriptorsFor(help)),
	};

	if (input.default === undefined) {
		const [{ id }] = input.ecosystems;
		const program = { name: input.name, ecosystem: id };

		return Command.make(input.name, inOrder(flags, order), (parsed) =>
			run<RequirementsOf<Input>>(
				toConfig({ ...parsed, ecosystem: Option.some(id) }, program, ownedKeys),
				input,
			),
		).pipe(Command.withDescription(commandDescription(help)), annotateFiles);
	}

	const ids = input.ecosystems.map((plugin) => plugin.id);
	const ecosystem = choiceFlag(ecosystemDescriptor(ids, help));
	const experimental = experimentalFlagsFor(experimentalDescriptorsFor(gatedEcosystems(input)));

	return Command.make(
		input.name,
		inOrder({ ...flags, ...experimental, ecosystem }, order),
		(parsed) =>
			run<RequirementsOf<Input>>(toConfig(parsed, { name: input.name }, ownedKeys), input),
	).pipe(Command.withDescription(commandDescription(help)), annotateFiles);
};

/** A command `makeBundleCommand` builds from plugins that require `Requirements`. */
export type BundleCommand<Requirements = never> = ReturnType<
	typeof makeBundleCommand<BundleCommandInput<Requirements>>
>;
