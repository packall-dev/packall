import { describe, expect, it } from "vitest";

import {
	allPlatforms,
	formatPlatformFilter,
	parsePlatformTarget,
	platformTargets,
} from "../src/platform.js";

describe("parsePlatformTarget", () => {
	it("parses os-cpu", () => {
		expect(parsePlatformTarget("linux-x64")).toEqual({ os: "linux", cpu: "x64" });
	});

	it("parses os-cpu-libc", () => {
		expect(parsePlatformTarget("linux-x64-musl")).toEqual({
			os: "linux",
			cpu: "x64",
			libc: "musl",
		});
	});

	it("is case- and whitespace-insensitive", () => {
		expect(parsePlatformTarget("  Darwin-ARM64 ")).toEqual({ os: "darwin", cpu: "arm64" });
	});

	// "every Windows and Linux binding" is how people actually describe a target
	// set, and it keeps working when a package later adds an arm64 build.
	it("parses a bare os as every architecture for it", () => {
		expect(parsePlatformTarget("linux")).toEqual({ os: "linux" });
	});

	it("reads os-libc as a libc, not an architecture", () => {
		expect(parsePlatformTarget("linux-musl")).toEqual({ os: "linux", libc: "musl" });
	});

	it.each([
		["windows", "win32"],
		["win", "win32"],
		["macos", "darwin"],
		["osx", "darwin"],
		["mac", "darwin"],
	])("corrects the alias %s to %s", (input, expected) => {
		expect(parsePlatformTarget(input)).toEqual({ os: expected });
	});

	// A bare OS is now a valid target, so an unknown one has to be rejected
	// rather than quietly matching nothing — a bundle missing every binding is
	// the exact failure this tool exists to prevent.
	it.each(["", "a-b-c-d", "linux-x64-glib", "nintendo", "x64"])("rejects %s", (input) => {
		expect(parsePlatformTarget(input)).toBeNull();
	});
});

describe("formatPlatformFilter", () => {
	it("renders All", () => {
		expect(formatPlatformFilter(allPlatforms)).toBe("all");
	});

	it("renders targets", () => {
		expect(
			formatPlatformFilter(
				platformTargets([
					{ os: "linux", cpu: "x64" },
					{ os: "linux", cpu: "x64", libc: "musl" },
				]),
			),
		).toBe("linux-x64,linux-x64-musl");
	});
});
