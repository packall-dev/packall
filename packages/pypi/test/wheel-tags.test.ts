import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import type { PlatformFilter } from "@packall/core";
import { allPlatforms, parsePlatformTarget, platformTargets } from "@packall/core";
import { parsePythonTargets } from "../src/python.js";
import {
	fitsPlatforms,
	fitsPython,
	isWheelPlatformTag,
	platformsOfTag,
	wheelTags,
} from "../src/wheel-tags.js";

const python = (value: string) => {
	const [target] = Result.getOrThrow(parsePythonTargets([value]));
	if (target === undefined) throw new Error(`no target in ${value}`);
	return target;
};

/** A filter for `--platform` values, each a shared target or else a raw tag. */
const filter = (...values: ReadonlyArray<string>): PlatformFilter =>
	platformTargets(
		values.flatMap((value) => parsePlatformTarget(value) ?? []),
		values.filter((value) => parsePlatformTarget(value) === null),
	);

describe("wheelTags", () => {
	it.each([
		[
			"numpy-2.2.6-cp312-cp312-win_amd64.whl",
			[{ python: "cp312", abi: "cp312", platform: "win_amd64" }],
		],
		[
			"six-1.16.0-py2.py3-none-any.whl",
			[
				{ python: "py2", abi: "none", platform: "any" },
				{ python: "py3", abi: "none", platform: "any" },
			],
		],
		[
			"numpy-2.2.6-cp310-cp310-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
			[
				{ python: "cp310", abi: "cp310", platform: "manylinux_2_17_x86_64" },
				{ python: "cp310", abi: "cp310", platform: "manylinux2014_x86_64" },
			],
		],
		[
			"pkg-1.0-1build-CP37-ABI3-Win32.whl",
			[{ python: "cp37", abi: "abi3", platform: "win32" }],
		],
	])("reads %s", (filename, tags) => {
		expect(wheelTags(filename)).toEqual(tags);
	});

	it.each([
		"requests-2.32.3.tar.gz",
		"pkg-1.0-py3-none.whl",
		"pkg-1.0-a-b-py3-none-any.whl",
		"pkg-1.0-py3--any.whl",
	])("reads no tags from %s", (filename) => {
		expect(wheelTags(filename)).toBeUndefined();
	});
});

describe("fitsPython", () => {
	it.each([
		["py3", "none", "3.12", true],
		["py2", "none", "3.12", false],
		["py38", "none", "3.12", true],
		["py313", "none", "3.12", false],
		["py312", "none", "3.12", true],
		["py3", "abi3", "3.12", false],
		["cp312", "cp312", "3.12", true],
		["cp312", "cp312t", "3.12", true],
		["cp312", "cp312", "3.13", false],
		["cp312", "none", "3.12", true],
		["cp312", "none", "3.13", false],
		["cp37", "abi3", "3.12", true],
		["cp313", "abi3", "3.12", false],
		["cp312", "abi3", "3.12", true],
		["cp315", "abi3t", "3.15", true],
		["cp315", "abi3t", "3.16", true],
		["cp315", "abi3t", "3.14", false],
		["py3", "abi3t", "3.15", false],
		["cp312", "cp311", "3.12", false],
		["cp312", "pypy312_pp73", "3.12", false],
		["pp310", "pypy310_pp73", "3.10", true],
		["pp310", "pypy310_pp73", "cp310", false],
		["pp310", "pypy310_pp73", "3.11", false],
		["pp310", "pypy39_pp73", "3.10", false],
		["pp3", "none", "3.10", true],
		["pp3", "none", "cp310", false],
		["cp312", "cp312", "cp312", true],
		["ip27", "none", "3.12", false],
		["graalpy311", "graalpy311_graalpy242_311_native", "3.11", false],
	])("%s-%s installs on %s: %s", (pythonTag, abi, target, fits) => {
		expect(fitsPython({ python: pythonTag, abi, platform: "any" }, python(target))).toBe(fits);
	});
});

describe("fitsPlatforms", () => {
	it.each([
		["manylinux_2_17_x86_64", ["linux-x64"], true],
		["musllinux_1_2_x86_64", ["linux-x64"], true],
		["linux_x86_64", ["linux-x64"], true],
		["musllinux_1_2_x86_64", ["linux-x64-musl"], true],
		["manylinux_2_17_x86_64", ["linux-x64-musl"], false],
		["linux_x86_64", ["linux-x64-musl"], false],
		["manylinux_2_17_x86_64", ["linux-x64-glibc"], true],
		["manylinux_2_17_aarch64", ["linux-x64"], false],
		["manylinux_2_17_aarch64", ["linux-arm64"], true],
		["manylinux_2_17_aarch64", ["linux"], true],
		["win_amd64", ["win32"], true],
		["win32", ["win32"], true],
		["win_arm64", ["win32"], true],
		["win_arm64", ["win32-x64"], false],
		["macosx_11_0_arm64", ["darwin-arm64"], true],
		["macosx_10_13_universal2", ["darwin-arm64"], true],
		["macosx_10_13_universal2", ["darwin-x64"], true],
		["macosx_10_9_x86_64", ["darwin-arm64"], false],
		["macosx_10_9_x86_64", ["darwin-x64"], true],
		["macosx_11_0_arm64", ["darwin-x64"], false],
		["android_21_arm64_v8a", ["android-arm64"], true],
		["any", ["win32"], true],
		["manylinux_2_17_x86_64", ["win32", "linux-x64"], true],
		["manylinux_2_17_x86_64", ["manylinux_2_28_x86_64"], true],
		["manylinux2014_x86_64", ["manylinux_2_28_x86_64"], true],
		["manylinux_2_34_x86_64", ["manylinux_2_28_x86_64"], false],
		["manylinux_2_17_aarch64", ["manylinux_2_28_x86_64"], false],
		["musllinux_1_2_x86_64", ["manylinux_2_28_x86_64"], false],
		["manylinux_2_5_x86_64", ["manylinux2014_x86_64"], true],
		["musllinux_1_1_x86_64", ["musllinux_1_2_x86_64"], true],
		["linux_x86_64", ["manylinux_2_28_x86_64"], true],
		["linux_x86_64", ["musllinux_1_2_x86_64"], true],
		["linux_aarch64", ["manylinux_2_28_x86_64"], false],
		["linux_x86_64", ["macosx_14_0_x86_64"], false],
		["macosx_11_0_arm64", ["macosx_14_0_arm64"], true],
		["macosx_10_13_universal2", ["macosx_14_0_arm64"], true],
		["macosx_15_0_arm64", ["macosx_14_0_arm64"], false],
		["macosx_10_9_x86_64", ["macosx_14_0_arm64"], false],
		["macosx_10_9_x86_64", ["macosx_14_0_x86_64"], true],
		["macosx_10_13_universal2", ["macosx_14_0_x86_64"], true],
		["macosx_10_6_fat3", ["macosx_14_0_x86_64"], true],
		["macosx_10_6_fat3", ["macosx_10_6_i386"], true],
		["macosx_10_6_fat32", ["macosx_14_0_x86_64"], false],
		["macosx_14_2_arm64", ["macosx_14_5_arm64"], false],
		["macosx_14_2_arm64", ["macosx_14_2_arm64"], true],
		["win_amd64", ["win_amd64"], true],
		["win32", ["win_amd64"], false],
		["android_24_arm64_v8a", ["android_21_arm64_v8a"], false],
		["android_21_arm64_v8a", ["android_24_arm64_v8a"], true],
		["any", ["manylinux_2_28_x86_64"], true],
		["freebsd_14_0_release_amd64", ["linux-x64"], false],
	])("%s installs on %j: %s", (platform, values, fits) => {
		expect(fitsPlatforms(platform, filter(...values))).toBe(fits);
	});

	it("takes every tag when the filter names every platform", () => {
		expect(fitsPlatforms("freebsd_14_0_release_amd64", allPlatforms)).toBe(true);
	});

	it("takes every tag when each value given is another ecosystem's own", () => {
		expect(fitsPlatforms("win_amd64", platformTargets([], ["osx.14-arm64"]))).toBe(true);
	});
});

describe("platformsOfTag", () => {
	it.each([
		["manylinux_2_17_x86_64", ["linux-x64"]],
		["musllinux_1_2_aarch64", ["linux-arm64-musl"]],
		["win_amd64", ["win32-x64"]],
		["win32", ["win32-ia32"]],
		["macosx_10_13_universal2", ["darwin-x64", "darwin-arm64"]],
		["any", []],
		["freebsd_14_0_release_amd64", []],
	])("names %s as %j", (platform, platforms) => {
		expect(platformsOfTag(platform)).toEqual(platforms);
	});
});

describe("isWheelPlatformTag", () => {
	it.each([
		["manylinux_2_28_x86_64", true],
		["manylinux2014_aarch64", true],
		["manylinux1_x86_64", true],
		["musllinux_1_2_x86_64", true],
		["linux_x86_64", true],
		["win_amd64", true],
		["win_arm64", true],
		["macosx_14_0_arm64", true],
		["android_21_arm64_v8a", true],
		["windows", false],
		["manylinux", false],
		["any", false],
		["linux-x64", false],
		["linux_x64", false],
		["manylinux_2_28_x64", false],
		["macosx_14_0_arm", false],
	])("reads %s as a wheel platform tag: %s", (value, read) => {
		expect(isWheelPlatformTag(value)).toBe(read);
	});
});
