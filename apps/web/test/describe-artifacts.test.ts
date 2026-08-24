/**
 * What counts as an artifact after a run.
 *
 * The panel answers "what did that command make", and a bundle's own summary
 * files are not that. They also only exist as loose files under `--layout dir`
 * and `--layout flat` — every other layout seals them inside the archive — so
 * counting them made the same bundle report a different number of artifacts
 * depending on how it was laid out.
 */
import type { ResolvedCommandContext } from "just-bash/browser";
import { describe, expect, it } from "vitest";

import { describeArtifacts } from "../src/features/runner/shell/commands";

const HOME = "/home/user";

/** A context whose `stat` reports every given path as a file. */
const contextOf = (files: ReadonlyArray<string>, directories: ReadonlyArray<string> = []) =>
	({
		fs: {
			stat: (path: string) => {
				if (files.includes(path)) return Promise.resolve({ isFile: true, size: 10 });
				if (directories.includes(path)) return Promise.resolve({ isFile: false, size: 0 });
				return Promise.reject(new Error("ENOENT"));
			},
		},
	}) as unknown as ResolvedCommandContext;

const pathsOf = async (written: ReadonlyArray<string>, context: ResolvedCommandContext) =>
	(await describeArtifacts(written, ["packall", "react"], context)).map(
		(artifact) => artifact.path,
	);

describe("describeArtifacts", () => {
	it("leaves out the manifest and the import guide", async () => {
		const written = [
			`${HOME}/react@19.2.8.tgz`,
			`${HOME}/bundle-manifest.json`,
			`${HOME}/IMPORT.md`,
		];

		expect(await pathsOf(written, contextOf(written))).toEqual([`${HOME}/react@19.2.8.tgz`]);
	});

	it("keeps loose summary paths with the visible artifacts", async () => {
		const written = [
			`${HOME}/react/@19.2.8.tgz`,
			`${HOME}/bundle-manifest.json`,
			`${HOME}/IMPORT.md`,
		];
		const [artifact] = await describeArtifacts(
			written,
			["packall", "react"],
			contextOf(written),
		);

		expect(artifact?.summaryPaths).toEqual([
			`${HOME}/bundle-manifest.json`,
			`${HOME}/IMPORT.md`,
		]);
	});

	// The names are matched as file names, not as substrings of a path.
	it("keeps a package that merely looks like one of them", async () => {
		const written = [`${HOME}/IMPORT.md@1.0.0.tgz`, `${HOME}/nested/bundle-manifest.json`];

		expect(await pathsOf(written, contextOf(written))).toEqual([`${HOME}/IMPORT.md@1.0.0.tgz`]);
	});

	it("still drops directories and paths that no longer exist", async () => {
		const written = [`${HOME}/react@19.2.8.tgz`, `${HOME}/tree`, `${HOME}/gone.tgz`];

		expect(
			await pathsOf(written, contextOf([`${HOME}/react@19.2.8.tgz`], [`${HOME}/tree`])),
		).toEqual([`${HOME}/react@19.2.8.tgz`]);
	});
});
