import { describe, expect, it } from "vitest";

import manifest from "../package.json" with { type: "json" };

describe("the published entry points", () => {
	it("installs npmb and no other command", () => {
		expect.soft(Object.keys(manifest.bin)).toEqual(["npmb"]);
		expect.soft(Object.keys(manifest.publishConfig.bin)).toEqual(["npmb"]);
	});

	it("gives npmb its own subpath", () => {
		expect
			.soft(manifest.publishConfig.exports["./bin/npmb"])
			.toBe(manifest.publishConfig.bin.npmb);
		expect.soft(manifest.exports["./bin/npmb"]["@packall/dev.src"]).toBe(manifest.bin.npmb);
	});
});
