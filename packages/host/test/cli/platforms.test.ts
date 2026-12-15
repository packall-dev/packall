import { describe, expect, it } from "vitest";

import { allPlatforms, platformTargets } from "@packall/core";
import { asksPlatforms, narrowedTo } from "../../src/cli/prompts/platforms.js";

const config = { interactive: false, yes: false, dryRun: false, json: false, platform: [] };

describe("asksPlatforms", () => {
	it.each([
		["the size exceeds the default", config, true, true, true],
		["--interactive is on", { ...config, interactive: true }, false, true, true],
		["neither asks", config, false, true, false],
		["nothing can be asked", config, true, false, false],
		["under --yes", { ...config, yes: true }, true, true, false],
		["under --json", { ...config, json: true }, true, true, false],
		["--platform named them", { ...config, platform: ["linux-x64"] }, true, true, false],
	])("when %s", (_case, given, aboutSize, interactive, asked) => {
		expect(asksPlatforms(given, aboutSize, interactive)).toBe(asked);
	});
});

describe("narrowedTo", () => {
	const available = ["darwin-arm64", "linux-x64", "win32-x64"];

	it.each([
		["none", []],
		["every one", available],
	])("keeps the filter when %s is chosen", (_case, chosen) => {
		expect(narrowedTo(chosen, available, allPlatforms)).toBe(allPlatforms);
	});

	it("narrows to the platforms chosen", () => {
		expect(narrowedTo(["linux-x64", "win32-x64"], available, allPlatforms)).toEqual(
			platformTargets([
				{ os: "linux", cpu: "x64" },
				{ os: "win32", cpu: "x64" },
			]),
		);
	});
});
