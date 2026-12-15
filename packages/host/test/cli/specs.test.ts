import { describe, expect, it } from "vitest";

import { parseSpecs } from "@packall/core";
import { foreignSpecsError } from "../../src/cli/input/specs.js";
import { stubRun } from "./stub-ecosystem.js";

describe("foreignSpecsError", () => {
	const npmb = { name: "npmb", ecosystem: "npm" } as const;
	const own = {
		name: "react",
		selector: { _tag: "Tag", tag: "latest" },
		raw: "npm:react",
	} as const;
	const foreign = { ...own, name: "requests", ecosystem: "pypi", raw: "pypi:requests" } as const;

	it("lets a fixed command take a prefix naming its own ecosystem", () => {
		expect(foreignSpecsError([own], npmb)).toBeUndefined();
	});

	// The check reads what the parser decided, never the text: a `:` only
	// names an ecosystem when the router knows the id before it.
	it("takes npm:react and react alike, through the real parser", () => {
		const { specs } = parseSpecs(["npm:react", "react"], stubRun);
		expect(specs).toHaveLength(2);
		expect(foreignSpecsError(specs, npmb)).toBeUndefined();
	});

	it("refuses a prefix naming another ecosystem, and names packall", () => {
		const message = foreignSpecsError([own, foreign], npmb)?.message;
		expect.soft(message).toContain("npmb bundles npm packages only");
		expect.soft(message).toContain('packall "pypi:requests"');
		expect.soft(message).not.toContain("npm:react");
	});

	it("leaves packall to bundle from any of them", () => {
		expect(foreignSpecsError([own, foreign], { name: "packall" })).toBeUndefined();
	});

	it("explains how to switch commands when a spec cannot be pasted literally", () => {
		const message = foreignSpecsError(
			[foreign, { ...foreign, raw: "pypi:demo==$FAKE" }],
			npmb,
		)?.message;
		expect(message).toContain("with packall");
		expect(message).not.toContain('packall "pypi:requests"');
	});
});
