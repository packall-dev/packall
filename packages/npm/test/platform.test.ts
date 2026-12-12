import { describe, expect, it } from "vitest";

import { allPlatforms, platformTargets } from "@packall/core";
import { isIncluded, matchesTarget } from "../src/platform.js";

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
		expect.soft(matchesTarget({ os: ["!win32"] }, linux)).toBe(true);
		expect.soft(matchesTarget({ os: ["!linux"] }, linux)).toBe(false);
	});

	it.each(["any", "*"])(
		"stops at %s or a matching negation, whichever comes first",
		(wildcard) => {
			expect.soft(matchesTarget({ os: [wildcard] }, linux)).toBe(true);
			expect.soft(matchesTarget({ os: [wildcard, "!linux"] }, linux)).toBe(true);
			expect.soft(matchesTarget({ os: ["!linux", wildcard] }, linux)).toBe(false);
		},
	);

	it("keeps checking for a negation after a positive match", () => {
		expect(matchesTarget({ os: ["linux", " !LINUX "] }, linux)).toBe(false);
	});

	it("ignores libc when the target does not specify one", () => {
		expect.soft(matchesTarget({ libc: ["musl"] }, linux)).toBe(true);
		expect.soft(matchesTarget({ libc: ["musl"] }, { ...linux, libc: "glibc" })).toBe(false);
	});

	it("accepts every architecture when the target names only an os", () => {
		expect.soft(matchesTarget({ os: ["linux"], cpu: ["arm64"] }, { os: "linux" })).toBe(true);
		expect.soft(matchesTarget({ os: ["linux"], cpu: ["x64"] }, { os: "linux" })).toBe(true);
		expect.soft(matchesTarget({ os: ["darwin"], cpu: ["x64"] }, { os: "linux" })).toBe(false);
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
		expect.soft(isIncluded({ os: ["linux"], cpu: ["x64"] }, filter)).toBe(true);
		expect.soft(isIncluded({ os: ["darwin"], cpu: ["arm64"] }, filter)).toBe(false);
	});

	it("keeps a package that matches any one of several targets", () => {
		const filter = platformTargets([
			{ os: "linux", cpu: "x64" },
			{ os: "darwin", cpu: "arm64" },
		]);
		expect(isIncluded({ os: ["darwin"], cpu: ["arm64"] }, filter)).toBe(true);
	});

	it("keeps everything when every value given was another ecosystem's own", () => {
		const filter = platformTargets([], ["manylinux_2_28_x86_64"]);
		expect(isIncluded({ os: ["win32"], cpu: ["ia32"] }, filter)).toBe(true);
	});

	it("narrows by the shared targets beside another ecosystem's values", () => {
		const filter = platformTargets([{ os: "linux", cpu: "x64" }], ["manylinux_2_28_x86_64"]);
		expect(isIncluded({ os: ["win32"], cpu: ["ia32"] }, filter)).toBe(false);
	});
});
