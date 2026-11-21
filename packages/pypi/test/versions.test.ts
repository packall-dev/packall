import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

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

const upTo = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));

/** A version's parts, from which its normal form and its other spellings are written. */
const Parts = Schema.Struct({
	epoch: upTo(2),
	release: Schema.Array(upTo(12)).check(Schema.isMinLength(1), Schema.isMaxLength(4)),
	pre: Schema.UndefinedOr(Schema.Tuple([Schema.Literals(["a", "b", "rc"]), upTo(3)])),
	post: Schema.UndefinedOr(upTo(3)),
	dev: Schema.UndefinedOr(upTo(3)),
	local: Schema.UndefinedOr(
		Schema.Array(Schema.Union([upTo(20), Schema.Literals(["abc", "ubuntu", "x"])])).check(
			Schema.isMinLength(1),
			Schema.isMaxLength(3),
		),
	),
});
type Parts = typeof Parts.Type;

/** The choices PEP 440 allows in writing a version that do not change which version it is. */
const Spelling = Schema.Struct({
	prefix: Schema.Boolean,
	upper: Schema.Boolean,
	padded: Schema.Boolean,
	preWord: upTo(3),
	preSeparator: Schema.Literals(["", ".", "-", "_"]),
	preNumberSeparator: Schema.Literals(["", ".", "-", "_"]),
	omitPreZero: Schema.Boolean,
	post: Schema.Literals([".post", "-post", "_post", "post", ".rev", "-r", "-"]),
	dev: Schema.Literals([".dev", "-dev", "_dev", "dev"]),
	localSeparator: Schema.Literals([".", "-", "_"]),
});

const PRE_WORDS = { a: ["a", "alpha"], b: ["b", "beta"], rc: ["rc", "c", "pre", "preview"] };

/** `parts` in PEP 440's normal form. */
const normalForm = ({ epoch, release, pre, post, dev, local }: Parts): string =>
	[
		epoch === 0 ? "" : `${epoch}!`,
		release.join("."),
		pre === undefined ? "" : `${pre[0]}${pre[1]}`,
		post === undefined ? "" : `.post${post}`,
		dev === undefined ? "" : `.dev${dev}`,
		local === undefined ? "" : `+${local.join(".")}`,
	].join("");

/** `parts` written another way PEP 440 allows. */
const spelled = (parts: Parts, spelling: typeof Spelling.Type): string => {
	const { epoch, release, pre, post, dev, local } = parts;
	const preText = (() => {
		if (pre === undefined) return "";
		const words = PRE_WORDS[pre[0]];
		const word = `${spelling.preSeparator}${words[spelling.preWord % words.length]}`;
		// After a pre-release with no number, `-0` would be read as that number, not as a post release.
		const omitsZero =
			spelling.omitPreZero && pre[1] === 0 && !(post !== undefined && spelling.post === "-");
		return omitsZero ? word : `${word}${spelling.preNumberSeparator}${pre[1]}`;
	})();
	const text = [
		spelling.prefix ? "v" : "",
		epoch === 0 ? "" : `${epoch}!`,
		release
			.map((segment, index) => (spelling.padded && index === 0 ? `0${segment}` : segment))
			.join("."),
		preText,
		post === undefined ? "" : `${spelling.post}${post}`,
		dev === undefined ? "" : `${spelling.dev}${dev}`,
		local === undefined ? "" : `+${local.join(spelling.localSeparator)}`,
	].join("");
	return spelling.upper ? text.toUpperCase() : text;
};

const sign = (order: number): number => Math.sign(order) + 0;

describe("generated versions", () => {
	it.prop("are already in normal form when written in it", { parts: Parts }, ({ parts }) => {
		const text = normalForm(parts);

		expect(isVersion(text)).toBe(true);
		expect(normalizeVersion(text)).toBe(text);
	});

	it.prop(
		"read as one version however PEP 440 lets them be spelled",
		{ parts: Parts, spelling: Spelling },
		({ parts, spelling }) => {
			const normal = normalForm(parts);
			const other = spelled(parts, spelling);

			expect(normalizeVersion(other)).toBe(normal);
			expect(versionIdentity(other)).toBe(versionIdentity(normal));
			expect(compareVersions(other, normal)).toBe(0);
		},
	);

	it.prop(
		"order consistently: reversed, in a chain, and equal exactly when they share a key",
		{ a: Parts, b: Parts, c: Parts },
		({ a, b, c }) => {
			const [x, y, z] = [normalForm(a), normalForm(b), normalForm(c)] as const;

			expect(sign(compareVersions(x, y))).toBe(-sign(compareVersions(y, x)));
			expect(compareVersions(x, y) === 0).toBe(versionIdentity(x) === versionIdentity(y));
			for (const [p, q, r] of [
				[x, y, z],
				[x, z, y],
				[y, x, z],
				[y, z, x],
				[z, x, y],
				[z, y, x],
			] as const) {
				if (compareVersions(p, q) <= 0 && compareVersions(q, r) <= 0) {
					expect(compareVersions(p, r)).toBeLessThanOrEqual(0);
				}
			}
		},
	);
});
