import { describe, expect, it } from "vitest";

import type { PlatformFiles } from "@packall/core";
import { errorTag, platformWarning, quoteArgument } from "../src/summary.js";

describe("quoteArgument", () => {
	it.each([
		["react@^19", "react@^19"],
		["requests~=2.32", "requests~=2.32"],
		["requests==2.32.3", "requests==2.32.3"],
		["requests<3", '"requests<3"'],
		["requests>=2.31", '"requests>=2.31"'],
		["react@>=18", '"react@>=18"'],
		["requests==2.*", '"requests==2.*"'],
		["@babel/core", '"@babel/core"'],
		['a"b', '"a\\"b"'],
		["https://npm.example/$team/", "'https://npm.example/$team/'"],
		["a`b", "'a`b'"],
		['say "$x"', `'say "$x"'`],
	])("writes %s as %s", (argument, written) => {
		expect(quoteArgument(argument)).toBe(written);
	});

	// No one quoting keeps both a single quote and `$` literal in bash and PowerShell alike, so
	// the shell still expands these. This pins the known limit; it is not the output we want.
	it.each([
		["it's $x", `"it's $x"`],
		["team’s $x", '"team’s $x"'],
	])("leaves %s expandable, as %s", (argument, written) => {
		expect(quoteArgument(argument)).toBe(written);
	});
});

describe("errorTag", () => {
	it.each([
		[
			"a tagged error",
			Object.assign(new Error("boom"), { _tag: "OutputError" }),
			"OutputError",
		],
		["a plain error", new Error("boom"), undefined],
		["a non-string tag", Object.assign(new Error("boom"), { _tag: 7 }), undefined],
		["a thrown string", "boom", undefined],
		["null", null, undefined],
	])("reads %s", (_, error, tag) => {
		expect(errorTag(error)).toBe(tag);
	});
});

describe("platformWarning", () => {
	const MB = 1_000_000;
	const files = (over: Partial<PlatformFiles> = {}): PlatformFiles => ({
		files: 3,
		bytes: 833 * MB,
		exactBytes: 833 * MB,
		exact: true,
		complete: true,
		bounded: [],
		unknown: 0,
		ecosystems: ["pypi"],
		platforms: [
			{ platform: "linux-x64", bytes: 300 * MB, exact: true, complete: true },
			{ platform: "win32-x64", bytes: 533 * MB, exact: true, complete: true },
		],
		threshold: 250,
		thresholdGiven: false,
		exceeded: true,
		...over,
	});
	const input = {
		dryRun: false,
		platformGiven: false,
		askedAboutSize: false,
		narrowings: ["name fewer interpreters with --python"],
	};

	it("warns over the default, naming the narrowings and how to keep everything", () => {
		expect(platformWarning(files(), input)).toBe(
			"the bundle holds 833 MB of platform-specific files for 2 platforms, over the 250 MB " +
				"--platform-threshold default. Keep only the platforms you need with --platform, " +
				"name fewer interpreters with --python, or pass --platform-threshold 0 to keep every " +
				"platform without this warning.",
		);
	});

	it("says a dry run would hold it, and why some sizes are bounds", () => {
		expect(
			platformWarning(files({ bounded: ["npm"], exactBytes: 0, exact: false }), {
				...input,
				dryRun: true,
				narrowings: [],
			}),
		).toBe(
			"the bundle would hold up to 833 MB of platform-specific files for 2 platforms, over the 250 MB " +
				"--platform-threshold default. Keep only the platforms you need with --platform, or pass " +
				"--platform-threshold 0 to keep every platform without this warning. npm sizes are upper " +
				"bounds: the registry did not let this run read how large some files are.",
		);
	});

	it("claims no upper bound where some files have no size", () => {
		expect(
			platformWarning(
				files({
					bounded: ["npm"],
					exactBytes: 0,
					unknown: 1,
					exact: false,
					complete: false,
				}),
				{
					...input,
					dryRun: true,
					narrowings: [],
				},
			),
		).toBe(
			"the bundle would hold 833 MB (some sizes unknown) of platform-specific files for 2 platforms, over the 250 MB " +
				"--platform-threshold default. Keep only the platforms you need with --platform, or pass " +
				"--platform-threshold 0 to keep every platform without this warning. npm sizes are upper " +
				"bounds: the registry did not let this run read how large some files are. 1 file had no " +
				"size and counted as nothing.",
		);
	});

	it("warns of a limit crossed only by upper bounds", () => {
		expect(
			platformWarning(
				files({
					thresholdGiven: true,
					bounded: ["npm"],
					exactBytes: 200 * MB,
					exact: false,
					complete: true,
				}),
				input,
			),
		).toBe(
			"the bundle holds up to 833 MB of platform-specific files, over the 250 MB that " +
				"--platform-threshold allows, and 200 MB of it is known; the limit is not applied to " +
				"upper bounds. npm sizes are upper bounds: the registry did not let this run read how " +
				"large some files are.",
		);
	});

	it.each([
		["under the threshold", files({ exceeded: false }), input],
		["after the question was asked", files(), { ...input, askedAboutSize: true }],
		["with the platforms named", files(), { ...input, platformGiven: true }],
		["with nothing measured", undefined, input],
	])("says nothing %s", (_case, measured, given) => {
		expect(platformWarning(measured, given)).toBeUndefined();
	});
});
