import { Command } from "effect/cli";
import * as Option from "effect/Option";

import { toConfig } from "./config.js";
import { ecosystemDescriptor, SPECS_KEY } from "./descriptors.js";
import { choiceFlag, flagFor, sharedFlags, specsArgument } from "./flags.js";
import type { BundleCommandInput, RequirementsOf } from "./plugin.js";
import { descriptorsFor, ownedDescriptors } from "./plugin.js";
import { run } from "./run.js";

/**
 * What the tool is for, in one line, at the top of `--help`.
 *
 * The same sentence as the README's opening, because both answer the same
 * question and two versions of it would drift.
 * "Complete dependency closure" is the load-bearing part: the thing that
 * distinguishes this from `npm pack` is that it follows the graph.
 */
const DESCRIPTION =
	"Bundle npm packages and their complete dependency closure into tarballs you can carry " +
	"across an air gap and import into a registry on a restricted network.";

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
	const order = [SPECS_KEY, ...Object.keys(descriptorsFor(input))];
	const owned = ownedDescriptors(input);
	const ownedKeys = Object.keys(owned);
	const ownedFlags = Object.fromEntries(
		Object.entries(owned).map(([key, descriptor]) => [key, flagFor(descriptor)]),
	);
	const flags = { ...ownedFlags, [SPECS_KEY]: specsArgument, ...sharedFlags };

	if (input.default === undefined) {
		const [{ id }] = input.ecosystems;
		const program = { name: input.name, ecosystem: id };

		return Command.make(input.name, inOrder(flags, order), (parsed) =>
			run<RequirementsOf<Input>>(
				toConfig({ ...parsed, ecosystem: Option.some(id) }, program, ownedKeys),
				input,
			),
		).pipe(Command.withDescription(DESCRIPTION));
	}

	const ids = input.ecosystems.map((plugin) => plugin.id);
	const ecosystem = choiceFlag(ecosystemDescriptor(ids, input.default));

	return Command.make(input.name, inOrder({ ...flags, ecosystem }, order), (parsed) =>
		run<RequirementsOf<Input>>(toConfig(parsed, { name: input.name }, ownedKeys), input),
	).pipe(Command.withDescription(DESCRIPTION));
};

/** A command `makeBundleCommand` builds from plugins that require `Requirements`. */
export type BundleCommand<Requirements = never> = ReturnType<
	typeof makeBundleCommand<BundleCommandInput<Requirements>>
>;
