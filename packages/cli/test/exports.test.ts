import { describe, expect, it } from "vitest";

import manifest from "../package.json" with { type: "json" };

describe("the published entry points", () => {
	const published = manifest.publishConfig.exports;

	it("gives each command its own subpath", () => {
		expect(published["./bin/packall"]).toBe(manifest.publishConfig.bin.packall);
		expect(published["./bin/npmb"]).toBe(manifest.publishConfig.bin.npmb);
		expect(published["./bin/npmb"]).not.toBe(published["./bin/packall"]);
	});

	// `@packall/cli/bin` was the one entry before each command had its own, and
	// importing it ran `packall`.
	it("keeps ./bin as packall", () => {
		expect(published["./bin"]).toBe(published["./bin/packall"]);
		expect(manifest.exports["./bin"]).toEqual(manifest.exports["./bin/packall"]);
	});
});
