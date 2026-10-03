import { describe, expect, it } from "vitest";

import manifest from "../package.json" with { type: "json" };

describe("the published entry points", () => {
	const published = manifest.publishConfig.exports;

	it("gives each command its own subpath", () => {
		expect.soft(published["./bin/packall"]).toBe(manifest.publishConfig.bin.packall);
		expect.soft(published["./bin/npmb"]).toBe(manifest.publishConfig.bin.npmb);
		expect.soft(published["./bin/npmb"]).not.toBe(published["./bin/packall"]);
	});

	it("keeps ./bin as packall", () => {
		expect.soft(published["./bin"]).toBe(published["./bin/packall"]);
		expect.soft(manifest.exports["./bin"]).toEqual(manifest.exports["./bin/packall"]);
	});
});
