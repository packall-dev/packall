import { describe, expect, it } from "vitest";

import {
	compareVersions,
	isPrerelease,
	isVersion,
	normalizeVersion,
	parseSpecifier,
	pinsOneVersion,
	satisfies,
	selectMatching,
	versionIdentity,
} from "../src/versions.js";
import table from "./__fixtures__/pep440.json" with { type: "json" };

const specifier = (text: string) => {
	const read = parseSpecifier(text);
	if (read === undefined) throw new Error(`${text} did not read`);
	return read;
};

// Each answer in the table agrees with Python's `packaging`, the reference for PEP 440:
// scripts/check-pep440-table.py checks them.
describe("the PEP 440 table", () => {
	it("orders versions as the PEP does", () => {
		const shuffled = table.order.toReversed();

		expect(shuffled.toSorted(compareVersions)).toEqual(table.order);
	});

	it.each(table.equal)("reads %s and %s as one version", (a = "", b = "") => {
		expect.soft(compareVersions(a, b)).toBe(0);
		expect.soft(versionIdentity(a)).toBe(versionIdentity(b));
	});

	it.each(table.distinct)("keeps %s and %s apart", (a = "", b = "") => {
		expect.soft(compareVersions(a, b)).not.toBe(0);
		expect.soft(versionIdentity(a)).not.toBe(versionIdentity(b));
	});

	it.each(table.matches.map(([text, admits, refuses]) => ({ text, admits, refuses })))(
		"$text admits $admits and refuses $refuses",
		({ text, admits, refuses }) => {
			const read = specifier(String(text));

			for (const version of admits ?? []) {
				expect.soft(satisfies(version, read), `admits ${version}`).toBe(true);
			}
			for (const version of refuses ?? []) {
				expect.soft(satisfies(version, read), `refuses ${version}`).toBe(false);
			}
		},
	);

	it.each(table.invalid)("refuses the specifier %j", (text) => {
		expect(parseSpecifier(text)).toBeUndefined();
	});

	it.each(table.selects.map(([text, versions]) => ({ text, versions })))(
		"$text selects $versions, with PEP 440's prerelease rule",
		({ text, versions }) => {
			expect(selectMatching(table.selectFrom, specifier(String(text)), false)).toEqual(
				versions,
			);
		},
	);
});

describe("text PEP 440 cannot read", () => {
	it.each(["2004d", "foo", "1.0.x", "1_0", ""])("%j is not a version", (text) => {
		expect.soft(isVersion(text)).toBe(false);
		expect.soft(isPrerelease(text)).toBe(false);
		expect.soft(normalizeVersion(text)).toBe(text);
		expect.soft(versionIdentity(text)).not.toBe(versionIdentity("1.0"));
	});

	it("keeps text that spells a version's key apart from that version", () => {
		const key = versionIdentity("1.0");

		expect(versionIdentity(key)).not.toBe(key);
	});

	it("orders before every version, by its own numbers, without throwing", () => {
		expect(["1.0", "x10", "0.1", "x9"].toSorted(compareVersions)).toEqual([
			"x9",
			"x10",
			"0.1",
			"1.0",
		]);
	});

	it("satisfies only a === that spells it", () => {
		expect.soft(satisfies("foo", specifier("===FOO"))).toBe(true);
		expect.soft(satisfies("foo", specifier("===bar"))).toBe(false);
		expect.soft(satisfies("foo", specifier(""))).toBe(false);
		expect.soft(satisfies("foo", specifier("!=1.0"))).toBe(false);
		expect.soft(satisfies("foo", specifier("===foo,>=1.0"))).toBe(false);
	});

	it("takes a number past 15 digits for one, since the library rounds it", () => {
		const a = "20260101123456788";
		const b = "20260101123456789";

		expect.soft(isVersion(a)).toBe(false);
		expect.soft(isVersion("202601011234567")).toBe(true);
		expect.soft(isVersion("9007199254740993")).toBe(false);
		expect.soft(isVersion("1.0000000000000001")).toBe(true);
		expect.soft(versionIdentity(a)).not.toBe(versionIdentity(b));
		expect.soft(normalizeVersion(b)).toBe(b);
		expect.soft(parseSpecifier(`>=${a}`)).toBeUndefined();
		expect.soft(satisfies(a, specifier(`===${a}`))).toBe(true);
	});

	it("refuses a very long name without hanging", () => {
		const long = `1.${"0.".repeat(100_000)}x`;

		expect(isVersion(long)).toBe(false);
	});
});

describe("local versions", () => {
	it.each(["1.0+1e21", "1.0+0x10", "1.0+Infinity", "1.0+a.1e5", "1.0+abc1234567890123456"])(
		"%s is text the library's Number would misread, and stays one version",
		(text) => {
			expect.soft(isVersion(text)).toBe(true);
			expect.soft(normalizeVersion(text)).toBe(text.toLowerCase());
			expect.soft(satisfies(text, specifier(`==${text}`))).toBe(true);
			expect.soft(satisfies("1.0", specifier(`==${text}`))).toBe(false);
			expect.soft(compareVersions(text, "1.0")).toBeGreaterThan(0);
		},
	);

	it("compares a long number in a local segment exactly", () => {
		const low = "1.0+20260101123456788";
		const high = "1.0+20260101123456789";

		expect.soft(compareVersions(low, high)).toBeLessThan(0);
		expect.soft(versionIdentity(low)).not.toBe(versionIdentity(high));
	});
});

describe("normalizeVersion", () => {
	it.each([
		["1.0-RC.1", "1.0rc1"],
		["v1.0", "1.0"],
		["1.0-1", "1.0.post1"],
		["1.0.0", "1.0.0"],
		["1!1.0.DEV3", "1!1.0.dev3"],
		["1.0+Abc.1", "1.0+abc.1"],
		["1.0+abc-1_x", "1.0+abc.1.x"],
		["1.0+007", "1.0+7"],
	])("writes %s as %s", (text, normal) => {
		expect(normalizeVersion(text)).toBe(normal);
	});
});

describe("pinsOneVersion", () => {
	it.each([
		["==1.0", true],
		["===1.0", true],
		["==1.*", false],
		["==1.0,<2", false],
		[">=1.0", false],
		["", false],
	])("%j: %s", (text, pins) => {
		expect(pinsOneVersion(specifier(text))).toBe(pins);
	});
});
