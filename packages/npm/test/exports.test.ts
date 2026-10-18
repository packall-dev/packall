import { describe, expect, it } from "vitest";

import manifest from "../package.json" with { type: "json" };

describe("the published entry points", () => {
	it("gives npmb its own subpath", () => {
		expect(manifest.publishConfig.exports["./bin/npmb"]).toBe(manifest.publishConfig.bin.npmb);
	});
});
