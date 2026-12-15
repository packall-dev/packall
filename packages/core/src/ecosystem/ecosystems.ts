import * as Result from "effect/Result";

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
		[...others, defaultEcosystem].map((ecosystem) => [ecosystem.id, ecosystem]),
	);

	return { default: defaultEcosystem, of: (id) => byId.get(id) };
};

/** The id of the ecosystem a parsed spec belongs to, the run's default when it names none. */
export const specEcosystem = (spec: PackageSpec, ecosystems: Ecosystems): string =>
	spec.ecosystem ?? ecosystems.default.id;

/**
 * The ecosystem with this id.
 *
 * Throws when `ecosystems` has none, which the id of a package resolved in the
 * same run always has.
 */
export const ecosystemOf = (id: string, ecosystems: Ecosystems): Ecosystem => {
	const ecosystem = ecosystems.of(id);
	if (ecosystem === undefined) {
		throw new Error(`no ecosystem "${id}" in this run`);
	}
	return ecosystem;
};

/**
 * Writes a package the way its ecosystem does, prefixed with the ecosystem's
 * id exactly when that is not the run's default: `react@19.2.8` in a run whose
 * default is npm, `npm:react@19.2.8` in any other.
 *
 * Throws when `ecosystems` has no ecosystem with the package's id, which a
 * package resolved in the same run always has.
 */
export const formatPackage = (
	pkg: { readonly ecosystem: string; readonly name: string; readonly version: string },
	ecosystems: Ecosystems,
): string => {
	const ecosystem = ecosystemOf(pkg.ecosystem, ecosystems);
	const formatted = ecosystem.formatPackage(pkg.name, pkg.version);
	return ecosystem === ecosystems.default ? formatted : `${ecosystem.id}:${formatted}`;
};

/**
 * Writes a spec the way its ecosystem does, prefixed with the ecosystem's id
 * exactly when the spec named one other than the run's default:
 * `react@^19` for a spec with no prefix in a run whose default is npm,
 * `pypi:requests==2.32.3` in that run for one that named PyPI.
 *
 * Throws when `ecosystems` has no ecosystem with the spec's id, which a spec
 * parsed for the same run always has.
 */
export const formatSpec = (spec: PackageSpec, ecosystems: Ecosystems): string => {
	const ecosystem = ecosystemOf(specEcosystem(spec, ecosystems), ecosystems);
	const formatted = ecosystem.formatSpec(
		spec.name,
		spec.selector,
		spec.features ?? [],
		spec.condition,
	);
	return spec.ecosystem === undefined ? formatted : `${spec.ecosystem}:${formatted}`;
};

/**
 * The id a spec's prefix names: the text before its first `:`, when
 * `isKnown` takes it for an ecosystem's id. `pypi:requests` names `pypi`, and
 * `workspace:*` names none. A URL scheme followed by `://` never names an ecosystem.
 */
export const prefixedEcosystemId = (
	raw: string,
	isKnown: (id: string) => boolean,
): string | undefined => {
	const colon = raw.indexOf(":");
	if (colon <= 0 || raw.startsWith("//", colon + 1)) return undefined;

	const id = raw.slice(0, colon);
	return isKnown(id) ? id : undefined;
};

/**
 * Splits off a leading ecosystem prefix: `npm:react` is npm's `react`.
 *
 * Only the first `:` counts, and only when the text before it is the id of an
 * ecosystem in `ecosystems`. The rest goes to that ecosystem untouched.
 * Anything else — `workspace:*`, `file:../x`, `git+https://…`, a URL, an id
 * the run does not have — is not a prefix, and the whole string goes to the
 * default ecosystem.
 */
export const splitEcosystemPrefix = (
	raw: string,
	ecosystems: Ecosystems,
): { readonly ecosystem: Ecosystem | undefined; readonly text: string } => {
	const id = prefixedEcosystemId(raw, (candidate) => ecosystems.of(candidate) !== undefined);
	const ecosystem = id === undefined ? undefined : ecosystems.of(id);

	return id === undefined || ecosystem === undefined
		? { ecosystem: undefined, text: raw }
		: { ecosystem, text: raw.slice(id.length + 1) };
};

/**
 * Parses a single spec, routing it to its ecosystem's parser by prefix.
 *
 * A spec with no prefix belongs to `ecosystems.default`. The parser sees the
 * spec with the prefix removed, and never the prefix itself. A failure names
 * the spec as it was given, prefix and all.
 */
export const parseSpec = (
	raw: string,
	ecosystems: Ecosystems,
): Result.Result<PackageSpec, InvalidSpecError> => {
	const { ecosystem, text } = splitEcosystemPrefix(raw, ecosystems);
	const parsed = (ecosystem ?? ecosystems.default).parseSpec(text);

	if (parsed._tag === "Invalid") return Result.fail(new InvalidSpecError(raw, parsed.reason));

	return Result.succeed(
		ecosystem === undefined || ecosystem === ecosystems.default
			? { ...parsed.spec, raw }
			: { ...parsed.spec, ecosystem: ecosystem.id, raw },
	);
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
		const parsed = parseSpec(input, ecosystems);
		if (Result.isSuccess(parsed)) specs.push(parsed.success);
		else errors.push(parsed.failure);
	}
	return { specs, errors };
};
