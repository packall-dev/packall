import * as Effect from "effect/Effect";

import type { Inspection } from "../../inspection.js";
import { redactCredentials } from "../format.js";
import { allOf } from "../help.js";
import type { BundleCommandInput } from "../plugin.js";
import { gatedEcosystems } from "../plugin.js";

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

const inThisVersion = (features: ReadonlyArray<string>): string =>
	features.length === 0
		? "Nothing is experimental in this version."
		: `Experimental in this version: ${features.join(", ")}.`;

const namesOf = (values: ReadonlyArray<string>) => [
	...new Set(values.flatMap((value) => value.split(/[,\s]+/)).filter((name) => name !== "")),
];

// Split only after masking URL credentials. A query can itself contain commas or spaces.
export const selectorsOf = (values: readonly string[], features: readonly string[]) => {
	const shown = namesOf(values.map(redactCredentials)).map((name) =>
		name.includes("://") ? "redacted-url" : name,
	);
	// Keep an explicit approval after a masked query without echoing the query itself.
	const named = namesOf(values).filter((name) => features.includes(name));
	return [...new Set([...shown, ...named])];
};

export function approvals(
	report: Inspection,
	selectors: readonly string[],
	command: BundleCommandInput<unknown>,
) {
	const features = gatedEcosystems(command);
	const unknown = report.diagnostics.flatMap((d) =>
		d.code === "unknown_experimental"
			? [selectors[d.index] === "redacted-url" ? "<redacted>" : (selectors[d.index] ?? "")]
			: [],
	);
	if (report.diagnostics.some((d) => d.code === "unknown_experimental" && d.severity === "error"))
		return Effect.fail(
			new UnknownExperimentalError(
				unknown,
				`Unrecognised --experimental value(s): ${unknown.join(", ")}\n  ${inThisVersion(features)}`,
			),
		);
	const missing = report.diagnostics.flatMap((d) =>
		d.code === "experimental_not_enabled" ? d.feature : [],
	);
	const label = (id: string) => command.ecosystems.find((e) => e.id === id)?.help.name ?? id;
	if (missing.length > 0) {
		const names = allOf(missing.map(label));
		const flags = missing.map((id) => "--experimental " + id).join(" ");
		return Effect.fail(
			new ExperimentalNotEnabledError(
				missing,
				`${names} ${missing.length === 1 ? "is" : "are"} experimental, and this run bundles from ${missing.length === 1 ? "it" : "them"}.\n  Pass ${flags} to bundle from ${names}.`,
			),
		);
	}
	return Effect.succeed([
		...unknown.map(
			(name) => `--experimental ${name} enables nothing. ${inThisVersion(features)}`,
		),
		...report.diagnostics.flatMap((d) =>
			d.code === "experimental_use"
				? `${label(d.feature)} support is experimental. Check that the bundle installs offline before you rely on it.`
				: [],
		),
	]);
}
