import { describe, expect, it } from "vitest";

import { InvalidSpecError } from "../src/errors.js";
import {
	dedupeSpecs,
	formatSpec,
	parseSpec,
	parseSpecs,
	validatePackageName,
} from "../src/spec.js";
import { defined } from "./defined.js";

describe("validatePackageName", () => {
	it.each(["lodash", "react-dom", "some.package", "some_thing", "@babel/core", "@scope/a-b.c_d"])(
		"accepts %s",
		(name) => {
			expect(validatePackageName(name)).toBeNull();
		},
	);

	it.each([
		["", "empty"],
		[".hidden", "leading period"],
		["_private", "leading underscore"],
		["UPPER", "capitals"],
		["has space", "whitespace"],
		["a/b", "unscoped slash"],
		["@scope", "missing name"],
		["@/name", "empty scope"],
		["@scope/", "empty name"],
		["@a/b/c", "two slashes"],
	])("rejects %s (%s)", (name) => {
		expect(validatePackageName(name)).not.toBeNull();
	});

	it("rejects names over 214 characters", () => {
		expect(validatePackageName("a".repeat(215))).toMatch(/longer than 214/);
		expect(validatePackageName("a".repeat(214))).toBeNull();
	});
});

describe("parseSpec", () => {
	it("defaults to the latest dist-tag", () => {
		expect(parseSpec("lodash")).toEqual({
			name: "lodash",
			selector: { _tag: "Tag", tag: "latest" },
			raw: "lodash",
		});
	});

	it("recognises an exact version", () => {
		expect(parseSpec("react@18.2.0").selector).toEqual({ _tag: "Exact", version: "18.2.0" });
	});

	it("recognises a range", () => {
		expect(parseSpec("react@^18.0.0").selector).toEqual({ _tag: "Range", range: "^18.0.0" });
	});

	it("recognises a dist-tag", () => {
		expect(parseSpec("typescript@next").selector).toEqual({ _tag: "Tag", tag: "next" });
	});

	// The `@` that starts a scope must not be mistaken for the version separator.
	it("handles scoped names without a version", () => {
		expect(parseSpec("@babel/core")).toEqual({
			name: "@babel/core",
			selector: { _tag: "Tag", tag: "latest" },
			raw: "@babel/core",
		});
	});

	it("handles scoped names with a version", () => {
		const spec = parseSpec("@babel/core@7.24.0");
		expect(spec.name).toBe("@babel/core");
		expect(spec.selector).toEqual({ _tag: "Exact", version: "7.24.0" });
	});

	it("handles scoped names with a range", () => {
		const spec = parseSpec("@babel/core@^7");
		expect(spec.name).toBe("@babel/core");
		expect(spec.selector).toEqual({ _tag: "Range", range: "^7" });
	});

	it("keeps a complex range intact", () => {
		expect(parseSpec("foo@>=1.0.0 <2.0.0").selector).toEqual({
			_tag: "Range",
			range: ">=1.0.0 <2.0.0",
		});
	});

	it("treats an empty selector as latest", () => {
		expect(parseSpec("lodash@").selector).toEqual({ _tag: "Tag", tag: "latest" });
	});

	it("trims surrounding whitespace", () => {
		expect(parseSpec("  lodash@1.0.0  ").name).toBe("lodash");
	});

	it.each(["", "   ", "@", "UPPER@1.0.0", "foo@!!!"])("rejects %s", (input) => {
		expect(() => parseSpec(input)).toThrow(InvalidSpecError);
	});
});

describe("parseSpecs", () => {
	// Reporting every typo at once matters when somebody pastes forty lines in.
	it("collects all errors rather than stopping at the first", () => {
		const { specs, errors } = parseSpecs(["lodash", "BAD", "react@18", "also bad"]);
		expect(specs.map((s) => s.name)).toEqual(["lodash", "react"]);
		expect(errors).toHaveLength(2);
		expect(defined(errors[0]).spec).toBe("BAD");
	});
});

describe("formatSpec / dedupeSpecs", () => {
	it("round-trips", () => {
		for (const input of ["lodash@latest", "react@18.2.0", "@babel/core@^7"]) {
			expect(formatSpec(parseSpec(input))).toBe(input);
		}
	});

	it("collapses duplicates, keeping the first", () => {
		const specs = [parseSpec("react@18.2.0"), parseSpec("lodash"), parseSpec("react@18.2.0")];
		expect(dedupeSpecs(specs)).toHaveLength(2);
	});
});
