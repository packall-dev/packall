import { describe, expect, it } from "vitest";

import type { Ecosystem } from "../src/ecosystem/ecosystem.js";
import type { Ecosystems } from "../src/ecosystem/ecosystems.js";
import {
	formatPackage,
	formatSpec,
	makeEcosystems,
	parseSpec,
	parseSpecs,
	prefixedEcosystemId,
	splitEcosystemPrefix,
} from "../src/ecosystem/ecosystems.js";
import { InvalidSpecError } from "../src/errors.js";
import type { PackageSpec } from "../src/spec.js";
import { dedupeSpecs } from "../src/spec.js";
import { defined } from "./defined.js";
import { FakeEcosystem } from "./fake-ecosystem.js";

const parse = (raw: string, ecosystems: Ecosystems): PackageSpec => {
	const parsed = parseSpec(raw, ecosystems);
	if (parsed._tag === "Failure") throw parsed.failure;
	return parsed.success;
};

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

	it("keeps the default when another ecosystem has its id", () => {
		const main = new FakeEcosystem("main");
		const ecosystems = makeEcosystems(main, [new FakeEcosystem("main")]);
		expect(ecosystems.of("main")).toBe(main);
		expect(parse("main:react", ecosystems).ecosystem).toBeUndefined();
	});
});

describe("ecosystem prefixes", () => {
	it("routes a known prefix to that ecosystem's parser, without the prefix", () => {
		const { other, ecosystems } = twoEcosystems();
		const spec = parse("other:@scope/thing@^7", ecosystems);
		expect(other.seen).toEqual(["@scope/thing@^7"]);
		expect(spec.name).toBe("@scope/thing");
		expect(spec.ecosystem).toBe("other");
		expect(spec.raw).toBe("other:@scope/thing@^7");
	});

	// Bare means the default, so naming the default is the same spec.
	it("reads a prefix naming the default ecosystem as no prefix at all", () => {
		const { ecosystems } = twoEcosystems();
		const { raw: _prefixed, ...prefixed } = parse("main:react@19.x", ecosystems);
		const { raw: _bare, ...bare } = parse("react@19.x", ecosystems);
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

	// The text before the colon has to be the id itself, and what follows it
	// reaches the parser exactly as given.
	it("leaves whitespace on either side of a prefix where it is", () => {
		const { main, other, ecosystems } = twoEcosystems();
		expect(parseSpec(" other:react", ecosystems)._tag).toBe("Failure");
		expect(main.seen).toEqual([" other:react"]);

		const spec = parse("other:react@1.0.0  ", ecosystems);
		expect(other.seen).toEqual(["react@1.0.0  "]);
		expect(spec.raw).toBe("other:react@1.0.0  ");
	});

	it("keeps the spec as it was given in raw", () => {
		const { ecosystems } = twoEcosystems();
		expect(parse("  react  ", ecosystems).raw).toBe("  react  ");
	});

	// Dependency protocols, URLs and ids the run does not have are not
	// prefixes. The default parser gets them whole.
	it.each([
		"workspace:*",
		"file:../local",
		"git+https://github.com/a/b.git",
		"https://example.com/x.tgz",
		"other://example.com/x.tgz",
		"pypi:requests",
		"OTHER:react",
		":react",
	])("hands %s to the default ecosystem untouched", (input) => {
		const { main, other, ecosystems } = twoEcosystems();
		expect(splitEcosystemPrefix(input, ecosystems)).toEqual({
			ecosystem: undefined,
			text: input,
		});
		expect(parseSpec(input, ecosystems)._tag).toBe("Failure");
		expect(main.seen).toEqual([input]);
		expect(other.seen).toEqual([]);
	});

	it.each([
		["other:react", "other"],
		["main:react", "main"],
		["other:a:b", "other"],
		["workspace:*", undefined],
		["OTHER:react", undefined],
		[":react", undefined],
		["react", undefined],
	])("reads %s as naming %s", (raw, id) => {
		expect(prefixedEcosystemId(raw, (known) => ["main", "other"].includes(known))).toBe(id);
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

describe("formatPackage", () => {
	/** An ecosystem that writes a version the way PEP 508 pins one. */
	class PinningEcosystem extends FakeEcosystem {
		override formatPackage(name: string, version: string): string {
			return `${name}==${version}`;
		}
	}

	it("prefixes a package exactly when its ecosystem is not the run's default", () => {
		const { ecosystems } = twoEcosystems();
		expect(formatPackage({ ecosystem: "main", name: "a", version: "1.0.0" }, ecosystems)).toBe(
			"a@1.0.0",
		);
		expect(formatPackage({ ecosystem: "other", name: "a", version: "1.0.0" }, ecosystems)).toBe(
			"other:a@1.0.0",
		);
	});

	it("leaves the name and version to the package's ecosystem", () => {
		const main = new FakeEcosystem("main");
		const ecosystems = makeEcosystems(main, [new PinningEcosystem("pinning")]);
		expect(
			formatPackage(
				{ ecosystem: "pinning", name: "requests", version: "2.32.3" },
				ecosystems,
			),
		).toBe("pinning:requests==2.32.3");
		expect(
			formatPackage(
				{ ecosystem: "pinning", name: "requests", version: "2.32.3" },
				makeEcosystems(new PinningEcosystem("pinning"), [main]),
			),
		).toBe("requests==2.32.3");
	});

	it("throws for an ecosystem the run does not have", () => {
		const { ecosystems } = twoEcosystems();
		expect(() =>
			formatPackage({ ecosystem: "npm", name: "a", version: "1.0.0" }, ecosystems),
		).toThrow('no ecosystem "npm" in this run');
	});
});

describe("an ecosystem from elsewhere", () => {
	it("routes a plain object parser and gives its failures the original input", () => {
		const rules: Ecosystem = new FakeEcosystem("plain");
		const ecosystems = makeEcosystems({
			id: "plain",
			parseSpec: (text) =>
				text === "bad"
					? { _tag: "Invalid", reason: "no" }
					: {
							_tag: "Parsed",
							spec: {
								name: text,
								selector: { _tag: "Tag", tag: "latest" },
								raw: text,
							},
						},
			formatPackage: (name, version) => `${name}@${version}`,
			formatSpec: (...args) => rules.formatSpec(...args),
			lockfiles: [],
			readInputFile: (...args) => rules.readInputFile(...args),
			includedFiles: () => [],
			filesRefused: () => undefined,
			filesMissing: () => undefined,
			builtFiles: () => [],
			builtFileWarning: (...args) => rules.builtFileWarning(...args),
			selectVersions: (...args) => rules.selectVersions(...args),
			compareVersions: (...args) => rules.compareVersions(...args),
			installsOneVersion: false,
			environments: () => rules.environments(),
			conditionHolds: (...args) => rules.conditionHolds(...args),
			sharedVersions: (...args) => rules.sharedVersions(...args),
			settleEnvironments: (...args) => rules.settleEnvironments(...args),
			namesVersion: (...args) => rules.namesVersion(...args),
			metadataFiles: (...args) => rules.metadataFiles(...args),
			bundledFiles: (...args) => rules.bundledFiles(...args),
			followsEdge: (...args) => rules.followsEdge(...args),
			requiresEdge: (...args) => rules.requiresEdge(...args),
			edgeTarget: (...args) => rules.edgeTarget(...args),
			includes: (...args) => rules.includes(...args),
			platformsOf: (...args) => rules.platformsOf(...args),
			filePlatforms: (...args) => rules.filePlatforms(...args),
			sizeBound: (...args) => rules.sizeBound(...args),
			narrowsAlong: (...args) => rules.narrowsAlong(...args),
			staysOffPlatform: (...args) => rules.staysOffPlatform(...args),
			treePath: (...args) => rules.treePath(...args),
			flatFileName: (...args) => rules.flatFileName(...args),
			fileSafeName: (...args) => rules.fileSafeName(...args),
			indexFiles: (...args) => rules.indexFiles(...args),
			importGuide: (...args) => rules.importGuide(...args),
			manifestEntry: (...args) => rules.manifestEntry(...args),
			manifestOptions: (...args) => rules.manifestOptions(...args),
		});
		const { specs, errors } = parseSpecs(["a", "plain:b", "bad", "plain:bad"], ecosystems);
		expect(specs).toEqual([
			{ name: "a", selector: { _tag: "Tag", tag: "latest" }, raw: "a" },
			{ name: "b", selector: { _tag: "Tag", tag: "latest" }, raw: "plain:b" },
		]);
		for (const error of errors) expect(error).toBeInstanceOf(InvalidSpecError);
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
		expect(formatSpec(parse("main:react@18.2.0", ecosystems), ecosystems)).toBe("react@18.2.0");
		expect(formatSpec(parse("other:react@18.2.0", ecosystems), ecosystems)).toBe(
			"other:react@18.2.0",
		);
	});

	it("writes each spec in its own ecosystem's syntax", () => {
		const ecosystems = makeEcosystems(new FakeEcosystem("main"), [
			new FakeEcosystem("pinned", { separator: "==" }),
		]);
		expect
			.soft(formatSpec(parse("pinned:a@1.0.0", ecosystems), ecosystems))
			.toBe("pinned:a==1.0.0");
		expect.soft(formatSpec(parse("a@1.0.0", ecosystems), ecosystems)).toBe("a@1.0.0");
	});

	it("dedupes a spec with its default-prefixed form, but not across ecosystems", () => {
		const { ecosystems } = twoEcosystems();
		const specs = ["main:react", "react", "react@latest", "other:react"].map((raw) =>
			parse(raw, ecosystems),
		);
		expect(dedupeSpecs(specs).map((spec) => formatSpec(spec, ecosystems))).toEqual([
			"react@latest",
			"other:react@latest",
		]);
	});

	it("keeps specs with other features apart, whatever their order", () => {
		const { ecosystems } = twoEcosystems();
		const specs = ["react", "react[a,b]", "react[b,a]", "react[a]"].map((raw) =>
			parse(raw, ecosystems),
		);
		expect(dedupeSpecs(specs).map((spec) => formatSpec(spec, ecosystems))).toEqual([
			"react@latest",
			"react[a,b]@latest",
			"react[a]@latest",
		]);
	});

	it("keeps specs with other conditions apart, and prints each with its own", () => {
		const { ecosystems } = twoEcosystems();
		const specs = ["react", "react if old", "react if old", "react if new"].map((raw) =>
			parse(raw, ecosystems),
		);
		expect(dedupeSpecs(specs).map((spec) => formatSpec(spec, ecosystems))).toEqual([
			"react@latest",
			"react@latest if old",
			"react@latest if new",
		]);
	});
});
