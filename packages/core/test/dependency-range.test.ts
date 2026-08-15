import { describe, expect, it } from "vitest";

import { parseDependencyTarget } from "../src/dependency-range.js";

const target = (raw: string) => parseDependencyTarget("pkg", raw);

/** Narrows to a registry edge, so asserting on the selector states the tag too. */
const selectorOf = (raw: string) => {
	const result = target(raw);
	if (result._tag !== "Registry") {
		throw new Error(
			`expected ${JSON.stringify(raw)} to be a registry edge, got ${result.reason}`,
		);
	}
	return result.selector;
};

describe("parseDependencyTarget — registry edges", () => {
	it("recognises a caret range", () => {
		expect(target("^1.0.0")).toEqual({
			_tag: "Registry",
			name: "pkg",
			selector: { _tag: "Range", range: "^1.0.0" },
		});
	});

	it("recognises an exact version", () => {
		expect(selectorOf("1.2.3")).toEqual({ _tag: "Exact", version: "1.2.3" });
	});

	it.each(["", "*", "x", "latest"])("treats %s as any version", (raw) => {
		expect(target(raw)).toEqual({
			_tag: "Registry",
			name: "pkg",
			selector: { _tag: "Range", range: "*" },
		});
	});

	it("recognises a private dist-tag", () => {
		expect(selectorOf("stable")).toEqual({ _tag: "Tag", tag: "stable" });
	});
});

describe("parseDependencyTarget — npm: aliases", () => {
	it("resolves to the aliased package", () => {
		expect(parseDependencyTarget("lodash4", "npm:lodash@^4.0.0")).toEqual({
			_tag: "Registry",
			name: "lodash",
			selector: { _tag: "Range", range: "^4.0.0" },
			aliasOf: "lodash4",
		});
	});

	// The aliased name may itself be scoped, so the `@` split needs the same
	// care as top-level spec parsing.
	it("handles a scoped alias target", () => {
		const result = parseDependencyTarget("core", "npm:@babel/core@7.24.0");
		expect(result).toMatchObject({ _tag: "Registry", name: "@babel/core" });
	});

	it("handles an alias with no version", () => {
		expect(parseDependencyTarget("x", "npm:lodash")).toMatchObject({
			_tag: "Registry",
			name: "lodash",
		});
	});

	it("rejects an empty alias", () => {
		expect(parseDependencyTarget("x", "npm:")._tag).toBe("Unsupported");
	});
});

describe("parseDependencyTarget — things that cannot be bundled", () => {
	it.each([
		["file:../local", "local file path"],
		["link:../other", "local link"],
		["workspace:*", "workspace protocol"],
		["git+https://github.com/a/b.git", "git dependency"],
		["github:user/repo", "GitHub shorthand"],
		["https://example.com/pkg.tgz", "remote tarball URL"],
	])("classifies %s", (raw, reason) => {
		expect(target(raw)).toEqual({ _tag: "Unsupported", name: "pkg", raw, reason });
	});

	it("treats bare owner/repo as a git shorthand", () => {
		expect(target("someuser/somerepo")._tag).toBe("Unsupported");
	});
});
