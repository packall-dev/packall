import { EcosystemId, EcosystemIds } from "../enums/ecosystem-id.js";
import { InvalidSpecError } from "../errors.js";
import type { PackageSpec } from "../spec.js";
import type { Ecosystem } from "./ecosystem.js";
import { npm } from "./npm.js";

/**
 * Every ecosystem a run can use, and which of them a spec with no prefix
 * belongs to.
 */
export type Ecosystems = {
	/** The ecosystem of a spec that does not name one. */
	readonly default: EcosystemId;
	readonly of: (id: EcosystemId) => Ecosystem;
};

const ecosystemById: Readonly<Record<EcosystemId, Ecosystem>> = {
	[EcosystemId.Npm]: npm,
};

/** The router for a run whose unprefixed specs belong to `defaultId`. */
export const makeEcosystems = (defaultId: EcosystemId = EcosystemId.Npm): Ecosystems => ({
	default: defaultId,
	of: (id) => ecosystemById[id],
});

const npmDefault = makeEcosystems();

const isEcosystemId = (text: string): text is EcosystemId => EcosystemIds.some((id) => id === text);

/**
 * Splits off a leading ecosystem prefix: `npm:react` is npm's `react`.
 *
 * Only the first `:` counts, and only when the text before it is a known
 * ecosystem id. Anything else — `workspace:*`, `file:../x`, `git+https://…`,
 * a URL, an id this build does not know — is not a prefix, and the whole string
 * goes to the default ecosystem as it always has.
 */
export const splitEcosystemPrefix = (
	raw: string,
): { readonly ecosystem: EcosystemId | undefined; readonly text: string } => {
	const input = raw.trim();
	const colon = input.indexOf(":");
	const prefix = input.slice(0, Math.max(colon, 0));

	return isEcosystemId(prefix)
		? { ecosystem: prefix, text: input.slice(colon + 1) }
		: { ecosystem: undefined, text: raw };
};

/** Parses one spec with `ecosystems` routing its prefix. */
const parseRouted = (raw: string, ecosystems: Ecosystems): PackageSpec => {
	const { ecosystem, text } = splitEcosystemPrefix(raw);
	if (ecosystem === undefined) return ecosystems.of(ecosystems.default).parseSpec(text);

	let spec: PackageSpec;
	try {
		spec = ecosystems.of(ecosystem).parseSpec(text);
	} catch (error) {
		// Reported as typed, prefix and all, rather than as the part the parser saw.
		if (error instanceof InvalidSpecError) throw new InvalidSpecError(raw, error.reason);
		throw error;
	}

	return ecosystem === ecosystems.default
		? { ...spec, raw: raw.trim() }
		: { ...spec, ecosystem, raw: raw.trim() };
};

/**
 * Parses a single spec, routing it to its ecosystem's parser by prefix.
 *
 * A spec with no prefix is npm's. The parser sees the spec with the prefix
 * removed, and never the prefix itself.
 *
 * @throws {InvalidSpecError} when the spec is not valid in its ecosystem.
 */
export const parseSpec = (raw: string): PackageSpec => parseRouted(raw, npmDefault);

/**
 * Parses many specs, collecting *every* failure rather than stopping at the
 * first. Somebody bundling forty packages should be told about all four typos
 * in one go, not made to re-run four times.
 *
 * `ecosystems` routes each prefix and owns the specs without one. When it is
 * omitted, a spec with no prefix is npm's.
 */
export const parseSpecs = (
	inputs: ReadonlyArray<string>,
	ecosystems: Ecosystems = npmDefault,
): {
	readonly specs: ReadonlyArray<PackageSpec>;
	readonly errors: ReadonlyArray<InvalidSpecError>;
} => {
	const specs: Array<PackageSpec> = [];
	const errors: Array<InvalidSpecError> = [];
	for (const input of inputs) {
		try {
			specs.push(parseRouted(input, ecosystems));
		} catch (error) {
			if (error instanceof InvalidSpecError) {
				errors.push(error);
			} else {
				throw error;
			}
		}
	}
	return { specs, errors };
};
