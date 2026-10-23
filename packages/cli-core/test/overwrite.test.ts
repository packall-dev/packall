import { describe, expect, it } from "vitest";

import { forcesOutput } from "../src/prompts/overwrite.js";
import { stubMixedRun, stubRun } from "./stub-ecosystem.js";

describe("forcesOutput", () => {
	const planned = { file: "react@18.2.0.tgz", name: "react", version: "18.2.0" };

	it.each(["react", "react@18.2.0", "npm:react", "npm:react@18.2.0"])(
		"names the output with %s",
		(spec) => {
			expect(forcesOutput(spec, planned, stubRun)).toBe(true);
		},
	);

	it.each(["react@18.3.0", "npm:react@18.3.0", "lodash", "npm:lodash"])(
		"does not name it with %s",
		(spec) => {
			expect(forcesOutput(spec, planned, stubRun)).toBe(false);
		},
	);

	it.each([
		["npm", "react", true],
		["npm", "npm:react@18.2.0", true],
		["npm", "pypi:react", false],
		["pypi", "react", false],
		["pypi", "react@18.2.0", false],
		["pypi", "npm:react", false],
		["pypi", "pypi:react", true],
		["pypi", "pypi:react@18.2.0", true],
		["pypi", "pypi:react@18.3.0", false],
	])(
		"in a mixed run, for an output of %s, takes %s as naming it: %s",
		(ecosystem, spec, named) => {
			expect(forcesOutput(spec, { ...planned, ecosystem }, stubMixedRun)).toBe(named);
		},
	);
});
