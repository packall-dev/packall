import { describe, expect, it } from "vitest";

import type { MarkerEnvironment } from "../src/marker.js";
import { evaluateMarker, parseMarker } from "../src/marker.js";
import { parseRequirement } from "../src/requirement.js";
import { parseSpecifier } from "../src/versions.js";
import table from "./__fixtures__/pep508.json" with { type: "json" };

const environments: Readonly<Record<string, MarkerEnvironment>> = table.environments;

const read = (text: string) => {
	const marker = parseMarker(text);
	if (marker === undefined) throw new Error(`${text} did not read`);
	return marker;
};

/** A requirement as the walk reads one: its parts, with a specifier PEP 440 can read. */
const readable = (text: string) => {
	const requirement = parseRequirement(text);
	return requirement !== undefined && parseSpecifier(requirement.specifier) !== undefined
		? requirement
		: undefined;
};

// Python's `packaging` is the reference for PEP 508. scripts/check-pep508-table.py checks each
// answer against it, and that the reader's two deliberate differences are the only ones.
describe("the PEP 508 table", () => {
	it.each(table.markers)(
		"answers $marker in $environment with the extras $extras: $holds",
		({ marker, environment, extras, holds }) => {
			expect(evaluateMarker(read(marker), environments[environment] ?? {}, extras)).toBe(
				holds ?? undefined,
			);
		},
	);

	it.each(table.invalidMarkers)("does not read the marker %j", (text) => {
		expect(parseMarker(text)).toBeUndefined();
	});

	it.each(table.stricterMarkers)("does not read %j, whose string holds an escape", (text) => {
		expect(parseMarker(text)).toBeUndefined();
	});

	it.each(table.undecidedMarkers)(
		"leaves %j, a comparison of two variables, undecided",
		(text) => {
			for (const environment of Object.values(environments)) {
				expect.soft(evaluateMarker(read(text), environment, [])).toBeUndefined();
			}
		},
	);

	it.each(table.requirements)(
		"reads the requirement $requirement",
		({ requirement, ...parts }) => {
			expect(readable(requirement)).toEqual({
				...parts,
				url: parts.url ?? undefined,
				marker: parts.marker ?? undefined,
			});
		},
	);

	it.each(table.invalidRequirements)("does not read the requirement %j", (text) => {
		expect(readable(text)).toBeUndefined();
	});
});
