import { describe, expect, it } from "vitest";

import manifest from "../package.json" with { type: "json" };

describe("the published entry points", () => {
	const published = manifest.publishConfig.exports;

	it("installs packall and no other command", () => {
		expect.soft(Object.keys(manifest.bin)).toEqual(["packall"]);
		expect.soft(Object.keys(manifest.publishConfig.bin)).toEqual(["packall"]);
	});

	it("gives packall its own subpath", () => {
		expect(published["./bin/packall"]).toBe(manifest.publishConfig.bin.packall);
	});

	it("keeps ./bin as packall", () => {
		expect.soft(published["./bin"]).toBe(published["./bin/packall"]);
		expect.soft(manifest.exports["./bin"]).toEqual(manifest.exports["./bin/packall"]);
	});
});
