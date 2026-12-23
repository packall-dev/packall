/**
 * The artifact list comes from the filesystem, so it has to agree with `ls` after any command,
 * including one typed in the terminal.
 *
 * A list keyed by path would lose a bundle when somebody moves it. The in-memory filesystem gives
 * each file a stable token that `mv` keeps, and the list follows that.
 */
import { Bash } from "just-bash/browser";
import { describe, expect, it } from "vitest";

import type { Artifact, ArtifactStore } from "../src/features/runner/shell/artifacts";
import { createArtifactStore } from "../src/features/runner/shell/artifacts";
import { reconcileArtifacts } from "../src/features/runner/shell/session";

const HOME = "/home/user";

const shellWith = (files: Record<string, string>) =>
	new Bash({ cwd: HOME, files, env: { HOME, PWD: HOME } });

const run = (bash: Bash, line: string) => bash.exec(line, { cwd: HOME, env: { PWD: HOME } });

const storeOver = async (bash: Bash, paths: ReadonlyArray<string>): Promise<ArtifactStore> => {
	const store = createArtifactStore();

	const artifacts: ReadonlyArray<Artifact> = await Promise.all(
		paths.map(async (path) => {
			const info = await bash.fs.stat(path);

			return {
				path,
				identity: info.identity,
				bytes: info.size,
				command: "packall react",
				at: new Date(0),
			};
		}),
	);

	store.add(artifacts);
	return store;
};

const paths = (store: ArtifactStore) => store.list().map((artifact) => artifact.path);

describe("reconcileArtifacts", () => {
	it("drops what an `rm` removed", async () => {
		const bash = shellWith({ [`${HOME}/a.tgz`]: "a", [`${HOME}/b.tgz`]: "b" });
		const store = await storeOver(bash, [`${HOME}/a.tgz`, `${HOME}/b.tgz`]);

		await run(bash, "rm a.tgz");
		await reconcileArtifacts(bash.fs, store);

		expect(paths(store)).toEqual([`${HOME}/b.tgz`]);
	});

	it("follows a file an `mv` renamed", async () => {
		const bash = shellWith({ [`${HOME}/a.tgz`]: "a" });
		const store = await storeOver(bash, [`${HOME}/a.tgz`]);

		await run(bash, "mv a.tgz offline.tgz");
		await reconcileArtifacts(bash.fs, store);

		expect(paths(store)).toEqual([`${HOME}/offline.tgz`]);
	});

	// Renaming a folder moves every artifact under it without touching any of them.
	it("follows a file whose directory was renamed", async () => {
		const bash = shellWith({ [`${HOME}/bundles/react/react.tgz`]: "react" });
		const store = await storeOver(bash, [`${HOME}/bundles/react/react.tgz`]);

		await run(bash, "mv bundles/react bundles/offline");
		await reconcileArtifacts(bash.fs, store);

		expect(paths(store)).toEqual([`${HOME}/bundles/offline/react.tgz`]);
	});

	it("keeps the rest of what it knows about a file it followed", async () => {
		const bash = shellWith({ [`${HOME}/a.tgz`]: "hello" });
		const store = await storeOver(bash, [`${HOME}/a.tgz`]);

		await run(bash, "mv a.tgz b.tgz");
		await reconcileArtifacts(bash.fs, store);

		expect(store.list()[0]).toMatchObject({
			path: `${HOME}/b.tgz`,
			bytes: 5,
			command: "packall react",
		});
	});

	// A copy is two files, and only the one the run wrote is the artifact.
	it("does not follow a copy", async () => {
		const bash = shellWith({ [`${HOME}/a.tgz`]: "a" });
		const store = await storeOver(bash, [`${HOME}/a.tgz`]);

		await run(bash, "cp a.tgz copy.tgz && rm a.tgz");
		await reconcileArtifacts(bash.fs, store);

		expect(paths(store)).toEqual([]);
	});

	it("costs nothing and changes nothing when every path is where it was", async () => {
		const bash = shellWith({ [`${HOME}/a.tgz`]: "a" });
		const store = await storeOver(bash, [`${HOME}/a.tgz`]);

		const before = store.list();
		await reconcileArtifacts(bash.fs, store);

		expect(store.list()).toBe(before);
	});
});
