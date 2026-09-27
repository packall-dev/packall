import * as Predicate from "effect/Predicate";

import { InvalidSpecError } from "../errors.js";
import type { PackageSpec } from "../spec.js";
import type { Ecosystem } from "./ecosystem.js";

/**
 * The ecosystems a run can use, and which of them a spec with no prefix
 * belongs to.
 */
export type Ecosystems = {
	/** The ecosystem of a spec that does not name one. */
	readonly default: Ecosystem;
	/** The ecosystem with this id, when the run has one. */
	readonly of: (id: string) => Ecosystem | undefined;
};

/**
 * The router for a run whose unprefixed specs belong to `defaultEcosystem`,
 * and whose prefixes may also name any of `others`.
 */
export const makeEcosystems = (
	defaultEcosystem: Ecosystem,
	others: ReadonlyArray<Ecosystem> = [],
): Ecosystems => {
	const byId = new Map(
		[defaultEcosystem, ...others].map((ecosystem) => [ecosystem.id, ecosystem]),
	);

	return { default: defaultEcosystem, of: (id) => byId.get(id) };
};

const isInvalidSpec = (error: unknown): error is InvalidSpecError =>
	Predicate.isTagged(error, "InvalidSpecError");

/**
 * Splits off a leading ecosystem prefix: `npm:react` is npm's `react`.
 *
 * Only the first `:` counts, and only when the text before it is the id of an
 * ecosystem in `ecosystems`. Anything else — `workspace:*`, `file:../x`,
 * `git+https://…`, a URL, an id the run does not have — is not a prefix, and the
 * whole string goes to the default ecosystem untouched.
 */
export const splitEcosystemPrefix = (
	raw: string,
	ecosystems: Ecosystems,
): { readonly ecosystem: Ecosystem | undefined; readonly text: string } => {
	const input = raw.trim();
	const colon = input.indexOf(":");
	const ecosystem = colon > 0 ? ecosystems.of(input.slice(0, colon)) : undefined;

	return ecosystem === undefined
		? { ecosystem: undefined, text: raw }
		: { ecosystem, text: input.slice(colon + 1) };
};

/**
 * Parses a single spec, routing it to its ecosystem's parser by prefix.
 *
 * A spec with no prefix belongs to `ecosystems.default`. The parser sees the
 * spec with the prefix removed, and never the prefix itself.
 *
 * @throws {InvalidSpecError} when the spec is not valid in its ecosystem.
 */
export const parseSpec = (raw: string, ecosystems: Ecosystems): PackageSpec => {
	const { ecosystem, text } = splitEcosystemPrefix(raw, ecosystems);
	if (ecosystem === undefined) return ecosystems.default.parseSpec(text);

	let spec: PackageSpec;
	try {
		spec = ecosystem.parseSpec(text);
	} catch (error) {
		// Reported as typed, prefix and all, rather than as the part the parser saw.
		if (isInvalidSpec(error)) throw new InvalidSpecError(raw, error.reason);
		throw error;
	}

	return ecosystem === ecosystems.default
		? { ...spec, raw: raw.trim() }
		: { ...spec, ecosystem: ecosystem.id, raw: raw.trim() };
};

/**
 * Parses many specs, collecting *every* failure rather than stopping at the
 * first. Somebody bundling forty packages should be told about all four typos
 * in one go, not made to re-run four times.
 *
 * `ecosystems` routes each prefix and owns the specs without one.
 */
export const parseSpecs = (
	inputs: ReadonlyArray<string>,
	ecosystems: Ecosystems,
): {
	readonly specs: ReadonlyArray<PackageSpec>;
	readonly errors: ReadonlyArray<InvalidSpecError>;
} => {
	const specs: Array<PackageSpec> = [];
	const errors: Array<InvalidSpecError> = [];
	for (const input of inputs) {
		try {
			specs.push(parseSpec(input, ecosystems));
		} catch (error) {
			if (isInvalidSpec(error)) {
				errors.push(error);
			} else {
				throw error;
			}
		}
	}
	return { specs, errors };
};
