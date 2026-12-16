import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import { evaluateMarker, parseMarker } from "../src/marker.js";
import { markerEnvironmentOf, parsePythonTargets, PYTHON_VERSIONS } from "../src/python.js";
import { admitsSeries, parseSpecifier } from "../src/versions.js";
import table from "./__fixtures__/environments.json" with { type: "json" };

const targetOf = (python: string) => {
	const [target] = Result.getOrThrow(parsePythonTargets([python]));
	if (target === undefined) throw new Error(`${python} names no interpreter`);
	return target;
};

// Python's `packaging` is the reference. scripts/check-environments-table.py checks each answer
// against it, over every full environment each interpreter stands for.
describe("the environments table", () => {
	it.each(table.requiresPython)(
		"reads requires-python $requiresPython as admitting Python $python: $admits",
		({ requiresPython, python, admits }) => {
			const specifier = parseSpecifier(requiresPython);
			expect(specifier !== undefined && admitsSeries(specifier, python)).toBe(admits);
		},
	);

	it.each(table.invalidRequiresPython)("does not read requires-python %j", (text) => {
		expect(parseSpecifier(text)).toBeUndefined();
	});

	it.each(table.markers)(
		"answers $marker for --python $python: $holds",
		({ marker, python, holds }) => {
			const read = parseMarker(marker);
			if (read === undefined) throw new Error(`${marker} did not read`);
			expect(evaluateMarker(read, markerEnvironmentOf(targetOf(python)), [])).toBe(
				holds ?? undefined,
			);
		},
	);
});

describe("parsePythonTargets", () => {
	it.each([
		[[], PYTHON_VERSIONS],
		[["all"], PYTHON_VERSIONS],
		[["3.12"], ["3.12"]],
		[["3.11,3.12"], ["3.12", "3.11"]],
		[
			["3.11 3.12", "3.9"],
			["3.12", "3.11", "3.9"],
		],
		[["3.10-3.12"], ["3.12", "3.11", "3.10"]],
		[["3.09"], ["3.9"]],
		[["CP312"], ["3.12"]],
		[["3.12,3.12,cp312"], ["3.12"]],
	])("reads %j as the series %j, newest first", (values, versions) => {
		expect(
			Result.getOrThrow(parsePythonTargets(values)).map((target) => target.version),
		).toEqual(versions);
	});

	it.each([
		[["cp312"], [{ asked: "cp312", version: "3.12", cpython: true }]],
		[["cp312", "3.12"], [{ asked: "3.12", version: "3.12", cpython: false }]],
		[["3.12", "cp312"], [{ asked: "3.12", version: "3.12", cpython: false }]],
	])("reads %j as %j, where a version gives way to no tag", (values, targets) => {
		expect(Result.getOrThrow(parsePythonTargets(values))).toEqual(targets);
	});

	it("fails naming each value that names no interpreter", () => {
		expect(parsePythonTargets(["3.12,py312", "3", "3.13-3.11", "3.11-4.1"])).toEqual(
			Result.fail(["py312", "3", "3.13-3.11", "3.11-4.1"]),
		);
	});

	it("accepts a range up to 50 release series and rejects wider or unsafe ranges", () => {
		const atCap = Result.getOrThrow(parsePythonTargets(["3.0-3.49"]));
		expect.soft(atCap).toHaveLength(50);
		expect.soft(atCap[0]?.version).toBe("3.49");
		expect.soft(atCap.at(-1)?.version).toBe("3.0");
		expect.soft(parsePythonTargets(["3.0-3.50"])).toEqual(Result.fail(["3.0-3.50"]));
		expect
			.soft(parsePythonTargets(["9007199254740992.0-9007199254740992.1"]))
			.toEqual(Result.fail(["9007199254740992.0-9007199254740992.1"]));
		expect
			.soft(parsePythonTargets(["3.9007199254740992-3.9007199254740993"]))
			.toEqual(Result.fail(["3.9007199254740992-3.9007199254740993"]));
	});

	it("knows what a CPython tag tells a marker, and what a version does not", () => {
		expect.soft(markerEnvironmentOf(targetOf("3.12"))).toEqual({ python_version: "3.12" });
		expect.soft(markerEnvironmentOf(targetOf("cp312"))).toEqual({
			python_version: "3.12",
			implementation_name: "cpython",
			platform_python_implementation: "CPython",
		});
	});
});
