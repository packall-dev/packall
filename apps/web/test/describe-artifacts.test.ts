/**
 * What counts as an artifact after a run.
 *
 * The panel answers "what did that command make", and the answer is every file
 * the run wrote and left standing — the manifest and the import guide included.
 * They were held out of this list for a while, on the grounds that only
 * `--layout dir` and `--layout flat` write them loose while every other layout
 * seals them inside the archive, so counting them makes the same bundle report
 * a different number depending on how it was laid out. That is true, and it is
 * a fact about the layouts: a panel that showed a directory with one of its
 * three files missing was answering the question with less than the command
 * made, and `IMPORT.md` is the file somebody carrying a bundle across an air
 * gap most needs to have brought with them.
 *
 * What is still excluded is what is not a file: a path written and then
 * removed, and the directories a `--layout dir` run makes on its way.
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
	it("keeps the manifest and the import guide, which are part of the bundle", async () => {
		const written = [
			`${HOME}/react@19.2.8.tgz`,
			`${HOME}/bundle-manifest.json`,
			`${HOME}/IMPORT.md`,
		];

		expect(await pathsOf(written, contextOf(written))).toEqual(written);
	});

	it("carries the command that produced them, so every file names its run", async () => {
		const written = [`${HOME}/react@19.2.8.tgz`, `${HOME}/IMPORT.md`];
		// The arguments, without the program name — `displayArgv` puts that on.
		const artifacts = await describeArtifacts(written, ["react"], contextOf(written));

		expect(artifacts.map((artifact) => artifact.command)).toEqual([
			"packall react",
			"packall react",
		]);
	});

	it("drops directories and paths that no longer exist", async () => {
		const written = [`${HOME}/react@19.2.8.tgz`, `${HOME}/tree`, `${HOME}/gone.tgz`];

		expect(
			await pathsOf(written, contextOf([`${HOME}/react@19.2.8.tgz`], [`${HOME}/tree`])),
		).toEqual([`${HOME}/react@19.2.8.tgz`]);
	});
});
