import { describe, expect, it } from "vitest";

import {
	allPlatforms,
	formatPlatformFilter,
	isIncluded,
	matchesTarget,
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

describe("matchesTarget", () => {
	const linux = { os: "linux", cpu: "x64" };

	it("accepts a package with no constraints", () => {
		expect(matchesTarget({}, linux)).toBe(true);
	});

	it("accepts a matching constraint", () => {
		expect(matchesTarget({ os: ["linux"], cpu: ["x64"] }, linux)).toBe(true);
	});

	it("rejects a non-matching os", () => {
		expect(matchesTarget({ os: ["darwin"] }, linux)).toBe(false);
	});

	// npm's `!` prefix means "anything except".
	it("honours negation", () => {
		expect(matchesTarget({ os: ["!win32"] }, linux)).toBe(true);
		expect(matchesTarget({ os: ["!linux"] }, linux)).toBe(false);
	});

	it("treats `any` as unconstrained", () => {
		expect(matchesTarget({ os: ["any"] }, linux)).toBe(true);
	});

	it("ignores libc when the target does not specify one", () => {
		expect(matchesTarget({ libc: ["musl"] }, linux)).toBe(true);
		expect(matchesTarget({ libc: ["musl"] }, { ...linux, libc: "glibc" })).toBe(false);
	});

	it("accepts every architecture when the target names only an os", () => {
		expect(matchesTarget({ os: ["linux"], cpu: ["arm64"] }, { os: "linux" })).toBe(true);
		expect(matchesTarget({ os: ["linux"], cpu: ["x64"] }, { os: "linux" })).toBe(true);
		expect(matchesTarget({ os: ["darwin"], cpu: ["x64"] }, { os: "linux" })).toBe(false);
	});
});

describe("isIncluded", () => {
	// The default. Bundling on a Mac must still produce a bundle that installs
	// on the Linux box inside the firewall, which means keeping every platform's
	// native binary even though npm would only install one of them.
	it("keeps everything under the All filter", () => {
		expect(isIncluded({ os: ["win32"], cpu: ["ia32"] }, allPlatforms)).toBe(true);
	});

	it("narrows to the listed targets", () => {
		const filter = platformTargets([{ os: "linux", cpu: "x64" }]);
		expect(isIncluded({ os: ["linux"], cpu: ["x64"] }, filter)).toBe(true);
		expect(isIncluded({ os: ["darwin"], cpu: ["arm64"] }, filter)).toBe(false);
	});

	it("keeps a package that matches any one of several targets", () => {
		const filter = platformTargets([
			{ os: "linux", cpu: "x64" },
			{ os: "darwin", cpu: "arm64" },
		]);
		expect(isIncluded({ os: ["darwin"], cpu: ["arm64"] }, filter)).toBe(true);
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
