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

	// The manifest and the import guide are artifacts like any other now, so
	// they arrive in this list rather than being added to it.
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
 * What one row of the tree composes to.
 *
 * The tree speaks in what is on the screen — `~/bundles`, because that is what
 * the row says — and the shell speaks in paths. These three are the whole of
 * the translation, and the tilde has to be gone before the argument is quoted:
 * quoting is exactly what stops a shell expanding one.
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
 * What deleting a row of the tree composes to.
 *
 * The one thing the panel does that cannot be taken back, so all three cases
 * are pinned. A folder goes as a folder — `rm -r bundles` rather than a `rm`
 * with fifty arguments — and the root is the exception, because `~` is where
 * the artifacts are rather than something a run wrote: `rm -r ~` took the
 * attached files, the shell's own manifest and the home directory with it.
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

	// Home has no row of its own, so `∕tmp` is the only root left — and a row
	// this page does not own. Deleting it means what is in it.
	it("takes a root's contents and not the root", () => {
		expect(removeCommandFor(node(`${ROOT_MARK}tmp`, true), shown)).toBe("rm -r /tmp/out");
	});

	it("quotes a path with a space in it", () => {
		expect(removeCommandFor(node("my bundles", true), shown)).toBe(
			'rm -r "/home/user/my bundles"',
		);
	});
});

/**
 * What the panel's own clear-all composes to.
 *
 * The trash on the section rule is the whole-tree version of a folder row's
 * delete, so it composes the same way: the top-level entries, recursively, in
 * one short line rather than a `rm` carrying fifty-seven paths.
 */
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

	// The button says "Clear the 2 shown" and has to remove two. `rm -r bundles`
	// would take the ones it is not offering to.
	it("names the files one by one under a filter", () => {
		expect(clearCommandFor(all.slice(0, 2), true)).toBe(
			"rm /home/user/bundles/react/react.tgz /home/user/bundles/react/scheduler.tgz",
		);
	});
});
