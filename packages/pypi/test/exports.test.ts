import { describe, expect, it } from "vitest";

import manifest from "../package.json" with { type: "json" };

describe("the published entry points", () => {
	it("installs pypib and no other command", () => {
		expect.soft(Object.keys(manifest.bin)).toEqual(["pypib"]);
		expect.soft(Object.keys(manifest.publishConfig.bin)).toEqual(["pypib"]);
	});

	it("gives pypib its own subpath", () => {
		expect
			.soft(manifest.publishConfig.exports["./bin/pypib"])
			.toBe(manifest.publishConfig.bin.pypib);
		expect.soft(manifest.exports["./bin/pypib"]["@packall/dev.src"]).toBe(manifest.bin.pypib);
	});

	it("exports the browser-safe /plugin entry point", () => {
		expect.soft(manifest.exports["./plugin"]["@packall/dev.src"]).toBe("./src/plugin/index.ts");
		expect.soft(manifest.exports["./plugin"].default).toBe("./dist/plugin/index.js");
		expect.soft(manifest.publishConfig.exports["./plugin"]).toBe("./dist/plugin/index.js");
	});
});
