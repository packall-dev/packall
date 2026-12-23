/**
 * An artifact is every file the run wrote and left standing, including the manifest and the import
 * guide. A path written and then removed is not one, and neither is a directory.
 */
import type { ResolvedCommandContext } from "just-bash/browser";
import { describe, expect, it } from "vitest";

import { describeArtifacts } from "../src/features/runner/shell/commands";

const HOME = "/home/user";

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
		const artifacts = await describeArtifacts(
			written,
			["pypib", "demo==1.0"],
			contextOf(written),
		);

		expect(artifacts.map((artifact) => artifact.command)).toEqual([
			"pypib demo==1.0",
			"pypib demo==1.0",
		]);
	});

	it("drops directories and paths that no longer exist", async () => {
		const written = [`${HOME}/react@19.2.8.tgz`, `${HOME}/tree`, `${HOME}/gone.tgz`];

		expect(
			await pathsOf(written, contextOf([`${HOME}/react@19.2.8.tgz`], [`${HOME}/tree`])),
		).toEqual([`${HOME}/react@19.2.8.tgz`]);
	});
});
