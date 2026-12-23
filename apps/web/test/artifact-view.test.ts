import { Bash } from "just-bash/browser";
import { describe, expect, it } from "vitest";

import type { ArtifactNode } from "../src/features/runner/artifact-tree";
import {
	downloadCommandFor,
	clearCommandFor,
	downloadCommandOver,
	removeCommandFor,
	renameCommandFor,
} from "../src/features/runner/artifact-view";
import type { Artifact } from "../src/features/runner/shell/artifacts";
import { ROOT_MARK } from "../src/lib/browser/path";

const artifact = (path: string): Artifact => ({
	path,
	identity: `memfs:${path}`,
	bytes: 10,
	command: "packall react",
	at: new Date(0),
});

describe("downloadCommandOver", () => {
	it("downloads files separately when the ZIP name is empty", () => {
		expect(
			downloadCommandOver(
				[
					artifact("/home/user/react/@19.2.8.tgz"),
					artifact("/home/user/bundle/react/@19.2.8.tgz"),
				],
				"  ",
			),
		).toBe("download /home/user/react/@19.2.8.tgz /home/user/bundle/react/@19.2.8.tgz");
	});

	it("names every shown artifact in a named ZIP", () => {
		expect(
			downloadCommandOver(
				[
					artifact("/home/user/react/@19.2.8.tgz"),
					artifact("/home/user/IMPORT.md"),
					artifact("/home/user/bundle-manifest.json"),
				],
				"offline bundle",
			),
		).toBe(
			'download --zip "offline bundle" /home/user/react/@19.2.8.tgz /home/user/IMPORT.md /home/user/bundle-manifest.json',
		);
	});
});

/**
 * The tree shows `~/bundles` and the shell takes paths. The tilde has to go before the argument is
 * quoted, because quoting stops a shell expanding it.
 */
const node = (path: string, isFolder: boolean): ArtifactNode => ({
	isFolder,
	path,
	name: path.slice(path.lastIndexOf("/") + 1),
});

describe("the commands one row composes to", () => {
	it("downloads a file as itself", () => {
		expect(downloadCommandFor(node("bundles/react.tgz", false))).toBe(
			"download /home/user/bundles/react.tgz",
		);
	});

	it("downloads a folder as one ZIP named after it", () => {
		expect(downloadCommandFor(node("bundles/react", true))).toBe(
			"download --zip react /home/user/bundles/react",
		);
	});

	it("renames through `mv`, which is what the terminal beside it would use", () => {
		expect(renameCommandFor(node("bundles/react.tgz", false), "bundles/offline.tgz")).toBe(
			"mv /home/user/bundles/react.tgz /home/user/bundles/offline.tgz",
		);
	});

	it("quotes both ends of a rename, so a name with a space is one argument", () => {
		expect(renameCommandFor(node("a.tgz", false), "my bundle.tgz")).toBe(
			'mv /home/user/a.tgz "/home/user/my bundle.tgz"',
		);
	});

	it("renames the literal file even when both names contain shell syntax", async () => {
		const from = "it's $FAKE.tgz";
		const to = "it's `echo FAKE`.tgz";
		const bash = new Bash({ files: { [`/home/user/${from}`]: "bundle" } });
		const result = await bash.exec(renameCommandFor(node(from, false), to));
		expect(result.exitCode).toBe(0);
		expect(await bash.fs.readFile(`/home/user/${to}`)).toBe("bundle");
	});

	it("puts back the real separator on a path outside home", () => {
		expect(downloadCommandFor(node(`${ROOT_MARK}tmp/out/react.tgz`, false))).toBe(
			"download /tmp/out/react.tgz",
		);
	});
});

/**
 * Deleting cannot be undone, so all three cases are pinned. A folder is removed as a folder. The
 * root is the exception, because `rm -r ~` would also take the attached files and the home
 * directory.
 */
describe("removeCommandFor", () => {
	const shown = [
		"bundles/react/react.tgz",
		"bundles/react/scheduler.tgz",
		"bundles/lodash.tgz",
		"notes-and-things.tgz",
		`${ROOT_MARK}tmp/out/react.tgz`,
	];

	it("takes a file as itself", () => {
		expect(removeCommandFor(node("bundles/lodash.tgz", false), shown)).toBe(
			"rm /home/user/bundles/lodash.tgz",
		);
	});

	it("takes a folder as a folder, however much is under it", () => {
		expect(removeCommandFor(node("bundles", true), shown)).toBe("rm -r /home/user/bundles");
	});

	// Home has no row of its own, so `∕tmp` is the only root in the tree. No run made it, so only
	// its contents go.
	it("takes a root's contents and not the root", () => {
		expect(removeCommandFor(node(`${ROOT_MARK}tmp`, true), shown)).toBe("rm -r /tmp/out");
	});

	it("quotes a path with a space in it", () => {
		expect(removeCommandFor(node("my bundles", true), shown)).toBe(
			'rm -r "/home/user/my bundles"',
		);
	});
});

/** Clears the whole tree through its top-level entries, in one short line. */
describe("clearCommandFor", () => {
	const all = [
		artifact("/home/user/bundles/react/react.tgz"),
		artifact("/home/user/bundles/react/scheduler.tgz"),
		artifact("/home/user/notes-and-things.tgz"),
		artifact("/tmp/out/react.tgz"),
	];

	it("takes each top-level entry, and opens a root one step further", () => {
		expect(clearCommandFor(all, false)).toBe(
			"rm -r /home/user/bundles /home/user/notes-and-things.tgz /tmp/out",
		);
	});

	// The button says "Clear the 2 shown", and `rm -r bundles` would take files it does not show.
	it("names the files one by one under a filter", () => {
		expect(clearCommandFor(all.slice(0, 2), true)).toBe(
			"rm /home/user/bundles/react/react.tgz /home/user/bundles/react/scheduler.tgz",
		);
	});
});
