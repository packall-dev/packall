import { describe, expect, it } from "vitest";

import type { SpecParse } from "@packall/core";
import { makeEcosystems } from "@packall/core";
import { forcesOutput } from "../../src/cli/prompts/overwrite.js";
import { StubEcosystem, stubMixedRun, stubRun } from "./stub-ecosystem.js";

describe("forcesOutput", () => {
	const planned = { file: "react@18.2.0.tgz", name: "react", version: "18.2.0" };

	it.each(["react", "react@18.2.0", "npm:react", "npm:react@18.2.0"])(
		"names the output with %s",
		(spec) => {
			expect(forcesOutput(spec, planned, stubRun)).toBe(true);
		},
	);

	it.each(["react@18.3.0", "npm:react@18.3.0", "lodash", "npm:lodash", "npm:"])(
		"does not name it with %s",
		(spec) => {
			expect(forcesOutput(spec, planned, stubRun)).toBe(false);
		},
	);

	it("asks the ecosystem what a spec of the output's own name names", () => {
		class NormalizingEcosystem extends StubEcosystem {
			override parseSpec(text: string): SpecParse {
				return {
					_tag: "Parsed",
					spec: {
						name: text.toLowerCase(),
						selector: { _tag: "Tag", tag: "latest" },
						raw: text,
					},
				};
			}

			override namesVersion(): boolean {
				return true;
			}
		}
		const run = makeEcosystems(new NormalizingEcosystem("pypi"));

		expect.soft(forcesOutput("React", planned, run)).toBe(true);
		expect.soft(forcesOutput("Lodash", planned, run)).toBe(false);
	});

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
