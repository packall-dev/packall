import { describe, expect, it } from "vitest";

import { forcesOutput } from "../src/prompts/overwrite.js";
import { stubRun } from "./stub-ecosystem.js";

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
});
