import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { cases } from "./conformance/cases.js";
import { describeRun } from "./conformance/describe.js";
import { runCase } from "./conformance/harness.js";

const SNAPSHOT_DIR = join(import.meta.dirname, "conformance", "snapshots");

/**
 * What the npm flow produces, recorded.
 *
 * These snapshots are the contract the ecosystem work is being measured
 * against: a change that moves one has changed what a user receives, and the
 * only right response is to say so deliberately — re-record, and say in the
 * merge request which line moved and why. A snapshot that moves unasked is a
 * defect, not a stale fixture.
 */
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
