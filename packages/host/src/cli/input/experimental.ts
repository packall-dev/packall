import * as Effect from "effect/Effect";

import type { ConfigLayer } from "../../config.js";
import type { Inspection } from "../../inspection.js";
import { redactCredentials } from "../format.js";
import { allOf } from "../help.js";
import type { BundleCommandInput } from "../plugin.js";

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

// Tokenize before any display cleanup. In particular a tab separates two
// selectors and must never turn them into a single approval.
export const selectorsOf = (values: readonly string[], features: readonly string[]) => {
	const masked = values.some((value) => value.includes("://"));
	const names = values.flatMap((value) => {
		const tokens = value.split(/[,\s]+/).filter(Boolean);
		const url = tokens.findIndex((token) => token.includes("://"));
		if (url < 0) return tokens;
		// Keep ordinary selectors (including wildcards) before the URL. After it,
		// commas and spaces can be part of credentials or a query. Retain only
		// explicit, known feature names there and mask the rest as one diagnostic.
		return [
			...tokens.slice(0, url),
			...tokens.slice(url + 1).filter((name) => features.includes(name)),
		];
	});
	return { masked, names: [...new Set(names)] };
};

// Dropping a CLI replacement can restore a stale selector from a file
// even when the current run needs no experimental features.
export function replayApprovals(
	report: Inspection,
	explicit: readonly string[] | undefined,
	masked: boolean,
	layers: readonly ConfigLayer[],
) {
	if (masked || explicit?.length === 0) return { repeatOriginal: true, experimental: [] };
	const required = report.required.filter((id) => report.approved.includes(id));
	if (
		explicit &&
		(layers.some((layer) => Object.hasOwn(layer.harness, "experimental")) ||
			report.diagnostics.some(
				(d) => d.code === "unknown_experimental" || d.code === "experimental_use",
			))
	)
		return { experimental: explicit };
	return { experimental: required };
}

export function approvals(
	report: Inspection,
	selectors: readonly string[],
	command: BundleCommandInput<unknown>,
	features: readonly string[],
) {
	const unknown = report.diagnostics.flatMap((d) =>
		d.code === "unknown_experimental" ? [redactCredentials(selectors[d.index] ?? "")] : [],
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
		const guidance =
			command.default === undefined
				? `Add ${allOf(missing.map((id) => JSON.stringify(id)))} to the experimental array in your configuration file.`
				: `Pass ${report.required.map((id) => "--experimental " + id).join(" ")} to bundle from ${names}.`;
		return Effect.fail(
			new ExperimentalNotEnabledError(
				missing,
				`${names} ${missing.length === 1 ? "is" : "are"} experimental, and this run bundles from ${missing.length === 1 ? "it" : "them"}.\n  ${guidance}`,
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
