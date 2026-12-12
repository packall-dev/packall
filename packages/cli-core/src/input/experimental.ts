import * as Effect from "effect/Effect";

import { redactCredentials } from "../format.js";
import type { HelpSource } from "../help.js";
import { allOf } from "../help.js";

/** A run that bundles from experimental ecosystems `--experimental` did not name. */
export class ExperimentalNotEnabledError extends Error {
	readonly _tag = "ExperimentalNotEnabledError" as const;

	constructor(
		/** The ids of the ecosystems the run needed `--experimental` for. */
		readonly features: ReadonlyArray<string>,
		message: string,
	) {
		super(message);
		this.name = "ExperimentalNotEnabledError";
	}
}

/** `--experimental` named something that is not experimental, under `--experimental-strict`. */
export class UnknownExperimentalError extends Error {
	readonly _tag = "UnknownExperimentalError" as const;

	constructor(
		readonly names: ReadonlyArray<string>,
		message: string,
	) {
		super(message);
		this.name = "UnknownExperimentalError";
	}
}

type ExperimentalChoice = {
	/** The experimental features `--experimental` named, each once, in the order given. */
	readonly enabled: ReadonlyArray<string>;
	/** One warning for each name that is not an experimental feature. */
	readonly warnings: ReadonlyArray<string>;
};

const inThisVersion = (features: ReadonlyArray<string>): string =>
	features.length === 0
		? "Nothing is experimental in this version."
		: `Experimental in this version: ${features.join(", ")}.`;

const namesOf = (values: ReadonlyArray<string>) => [
	...new Set(values.flatMap((value) => value.split(/[,\s]+/)).filter((name) => name !== "")),
];

/**
 * Reads `--experimental`, whose values may also be separated by commas or
 * whitespace, against the command's experimental `features`. A name that is
 * not one of them warns, or fails the run when `strict` is set.
 */
export const readExperimental = (
	values: ReadonlyArray<string>,
	features: ReadonlyArray<string>,
	strict: boolean,
): Effect.Effect<ExperimentalChoice, UnknownExperimentalError> => {
	// Mask each argument before splitting diagnostics. A URL's query can contain commas and spaces.
	const shown = values.map((value) => (value.includes(":") ? redactCredentials(value) : value));
	const unknown = namesOf(shown).filter((name) => !features.includes(name));
	if (strict && unknown.length > 0) {
		return Effect.fail(
			new UnknownExperimentalError(
				unknown,
				`Unrecognised --experimental value(s): ${unknown.join(", ")}\n  ${inThisVersion(features)}`,
			),
		);
	}

	return Effect.succeed({
		enabled: namesOf(values).filter((name) => features.includes(name)),
		warnings: unknown.map(
			(name) => `--experimental ${name} enables nothing. ${inThisVersion(features)}`,
		),
	});
};

/**
 * Refuses a run that bundles from the ecosystems in `missing`, which are
 * experimental and which `--experimental` did not name.
 */
export const notEnabledError = (
	missing: ReadonlyArray<HelpSource>,
): ExperimentalNotEnabledError => {
	const names = allOf(missing.map(({ help }) => help.name));
	const flags = missing.map(({ id }) => `--experimental ${id}`).join(" ");
	const one = missing.length === 1;
	return new ExperimentalNotEnabledError(
		missing.map(({ id }) => id),
		`${names} ${one ? "is" : "are"} experimental, and this run bundles from ${one ? "it" : "them"}.\n` +
			`  Pass ${flags} to bundle from ${names}.`,
	);
};

/** What a run that bundles from the experimental ecosystem `source` says once. */
export const experimentalNotice = ({ help }: HelpSource): string =>
	`${help.name} support is experimental. Check that the bundle installs offline before you rely on it.`;
