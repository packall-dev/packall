import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";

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

/**
 * Other ways of writing a case's command, which have to produce that case
 * exactly. No argument here holds a space, so each command splits on one.
 *
 * Read and compared rather than matched as file snapshots, so that `-u` can
 * never rewrite a case's snapshot from one of these.
 */
const spellings: ReadonlyArray<{ readonly snapshot: string; readonly command: string }> = [
	{ snapshot: "unscoped-per-spec", command: "--spec react@18.2.0 --layout per-spec" },
	{ snapshot: "unscoped-per-spec", command: "-s react@18.2.0 --layout per-spec" },
	{ snapshot: "unscoped-per-spec", command: "npm:react@18.2.0 --layout per-spec" },
	{ snapshot: "unscoped-per-spec", command: "-e npm react@18.2.0 --layout per-spec" },
	{
		snapshot: "scoped-beside-unscoped-per-spec",
		command: "@types/react@18.2.0 --spec react@18.2.0 --layout per-spec",
	},
	// Named with and without the prefix, it is still one spec.
	{
		snapshot: "duplicate-spec-per-spec",
		command: "npm:react@18.2.0 react@18.2.0 --layout per-spec",
	},
];

describe("conformance — the same command, spelled differently", () => {
	it.each(spellings)("$command matches $snapshot", async (spelling) => {
		const expected = await readFile(join(SNAPSHOT_DIR, `${spelling.snapshot}.json`), "utf8");
		await runCase(spelling.command.split(" "), async (output) => {
			const described = await describeRun(output);
			expect(`${JSON.stringify(described, null, "\t")}\n`).toBe(expected);
		});
	});
});

describe("conformance — specs beside a pinned file", () => {
	const project = join(import.meta.dirname, "conformance", "__fixtures__", "project");

	// The lockfile pins react@18.2.0, and js-tokens@4.0.0 beneath it.
	it("bundles the lockfile's graph and the specs', each package fetched once", async () => {
		const args = ["--file", join(project, "package.json"), "react@18.2.0", "js-tokens@3.0.2"];
		await runCase(args, async (output) => {
			const tarballs = output.requests
				.filter((url) => url.endsWith(".tgz"))
				.map((url) => basename(url));
			expect
				.soft(tarballs.toSorted())
				.toEqual([
					"js-tokens-3.0.2.tgz",
					"js-tokens-4.0.0.tgz",
					"loose-envify-1.4.0.tgz",
					"react-18.2.0.tgz",
				]);
			expect
				.soft((await readdir(output.outDir)).toSorted())
				.toEqual(["js-tokens@3.0.2.tgz", "react@18.2.0.tgz"]);
			expect.soft(output.stderr).toContain("2 specs resolved fresh, outside the lockfile");
		});
	});
});
