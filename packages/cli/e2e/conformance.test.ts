import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { cases } from "./conformance/cases.js";
import { describeRun } from "./conformance/describe.js";
import { runCase } from "./conformance/harness.js";

const SNAPSHOT_DIR = join(import.meta.dirname, "conformance", "snapshots");

/** A snapshot that moves says what a user receives has changed. */
describe("conformance", () => {
	it.each(cases)("$name", async (testCase) => {
		await runCase(testCase.args, async (output) => {
			const described = await describeRun(output);
			await expect(`${JSON.stringify(described, null, "\t")}\n`).toMatchFileSnapshot(
				join(SNAPSHOT_DIR, `${testCase.name}.json`),
			);
		});
	});
});
