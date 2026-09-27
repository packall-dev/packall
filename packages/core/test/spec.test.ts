import { describe, expect, it } from "vitest";

import type { Ecosystems } from "../src/ecosystem/ecosystems.js";
import {
	makeEcosystems,
	parseSpec,
	parseSpecs,
	splitEcosystemPrefix,
} from "../src/ecosystem/ecosystems.js";
import { InvalidSpecError } from "../src/errors.js";
import { dedupeSpecs, formatSpec } from "../src/spec.js";
import { defined } from "./defined.js";
import { FakeEcosystem } from "./fake-ecosystem.js";

/** A run with two ecosystems, `main` the default. */
const twoEcosystems = (): {
	readonly main: FakeEcosystem;
	readonly other: FakeEcosystem;
	readonly ecosystems: Ecosystems;
} => {
	const main = new FakeEcosystem("main");
	const other = new FakeEcosystem("other");
	return { main, other, ecosystems: makeEcosystems(main, [other]) };
};

describe("makeEcosystems", () => {
	it("finds each ecosystem by its id, and nothing else", () => {
		const { main, other, ecosystems } = twoEcosystems();
		expect(ecosystems.default).toBe(main);
		expect(ecosystems.of("main")).toBe(main);
		expect(ecosystems.of("other")).toBe(other);
		expect(ecosystems.of("npm")).toBeUndefined();
	});
});

describe("ecosystem prefixes", () => {
	it("routes a known prefix to that ecosystem's parser, without the prefix", () => {
		const { other, ecosystems } = twoEcosystems();
		const spec = parseSpec("other:@scope/thing@^7", ecosystems);
		expect(other.seen).toEqual(["@scope/thing@^7"]);
		expect(spec.name).toBe("@scope/thing");
		expect(spec.ecosystem).toBe("other");
		expect(spec.raw).toBe("other:@scope/thing@^7");
	});

	// Bare means the default, so naming the default is the same spec.
	it("reads a prefix naming the default ecosystem as no prefix at all", () => {
		const { ecosystems } = twoEcosystems();
		const { raw: _prefixed, ...prefixed } = parseSpec("main:react@19.x", ecosystems);
		const { raw: _bare, ...bare } = parseSpec("react@19.x", ecosystems);
		expect(prefixed).toEqual(bare);
		expect(prefixed.ecosystem).toBeUndefined();
	});

	it("splits on the first colon only", () => {
		const { other, ecosystems } = twoEcosystems();
		expect(splitEcosystemPrefix("other:a:b", ecosystems)).toEqual({
			ecosystem: other,
			text: "a:b",
		});
	});

	// Dependency protocols, URLs and ids the run does not have are not
	// prefixes. The default parser gets them whole.
	it.each([
		"workspace:*",
		"file:../local",
		"git+https://github.com/a/b.git",
		"https://example.com/x.tgz",
		"pypi:requests",
		"OTHER:react",
		":react",
	])("hands %s to the default ecosystem untouched", (input) => {
		const { main, other, ecosystems } = twoEcosystems();
		expect(splitEcosystemPrefix(input, ecosystems)).toEqual({
			ecosystem: undefined,
			text: input,
		});
		expect(() => parseSpec(input, ecosystems)).toThrow(InvalidSpecError);
		expect(main.seen).toEqual([input]);
		expect(other.seen).toEqual([]);
	});

	it("reports an invalid prefixed spec as typed, prefix included", () => {
		const { ecosystems } = twoEcosystems();
		const { errors } = parseSpecs(["other:bad name", "other:"], ecosystems);
		expect(errors.map((error) => error.spec)).toEqual(["other:bad name", "other:"]);
		expect(defined(errors[1]).reason).toBe("spec is empty");
	});

	it("collects every failure rather than stopping at the first", () => {
		const { ecosystems } = twoEcosystems();
		const { specs, errors } = parseSpecs(["a", "bad one", "other:b", "also bad"], ecosystems);
		expect(specs.map((spec) => spec.name)).toEqual(["a", "b"]);
		expect(errors.map((error) => error.spec)).toEqual(["bad one", "also bad"]);
	});
});

describe("an ecosystem from elsewhere", () => {
	it("works as a plain object whose errors match by tag", () => {
		const ecosystems = makeEcosystems({
			id: "plain",
			parseSpec: (text) => {
				if (text === "bad") throw { _tag: "InvalidSpecError", spec: text, reason: "no" };
				return { name: text, selector: { _tag: "Tag", tag: "latest" }, raw: text };
			},
		});
		const { specs, errors } = parseSpecs(["a", "bad", "plain:bad"], ecosystems);
		expect(specs.map((spec) => spec.name)).toEqual(["a"]);
		expect(errors.map((error) => error.spec)).toEqual(["bad", "plain:bad"]);
		expect(errors.map((error) => error.message)).toEqual([
			'Invalid package spec "bad": no',
			'Invalid package spec "plain:bad": no',
		]);
	});
});

describe("formatSpec / dedupeSpecs", () => {
	it("prints a prefix exactly when the ecosystem is not the default", () => {
		const { ecosystems } = twoEcosystems();
		expect(formatSpec(parseSpec("main:react@18.2.0", ecosystems))).toBe("react@18.2.0");
		expect(formatSpec(parseSpec("other:react@18.2.0", ecosystems))).toBe("other:react@18.2.0");
	});

	it("dedupes a spec with its default-prefixed form, but not across ecosystems", () => {
		const { ecosystems } = twoEcosystems();
		const specs = ["main:react", "react", "react@latest", "other:react"].map((raw) =>
			parseSpec(raw, ecosystems),
		);
		expect(dedupeSpecs(specs).map(formatSpec)).toEqual(["react@latest", "other:react@latest"]);
	});
});
