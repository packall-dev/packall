/**
 * The tree is told about changes rather than rebuilt, because rebuilding opens every folder
 * somebody had collapsed.
 */
import { describe, expect, it } from "vitest";

import type { ArtifactFile } from "../src/features/runner/artifact-tree";
import { updatesBetween } from "../src/features/runner/artifact-tree";
import { ROOT_MARK } from "../src/lib/browser/path";

const file = (path: string, bytes = 10): ArtifactFile => ({ path, bytes });

const bundle = [
	file("bundles/react/react.tgz"),
	file("bundles/react/scheduler.tgz"),
	file("notes-and-things.tgz"),
];

describe("updatesBetween", () => {
	it("says nothing about a list that did not change", () => {
		expect(updatesBetween(bundle, bundle)).toEqual({ added: [], removed: [], resized: [] });
	});

	it("reports a new file as an addition and nothing else", () => {
		const after = [...bundle, file("bundles/lodash.tgz")];

		expect(updatesBetween(bundle, after)).toEqual({
			added: ["bundles/lodash.tgz"],
			removed: [],
			resized: [],
		});
	});

	it("reports one deleted file as itself, because its folder still has others", () => {
		const after = bundle.filter((entry) => entry.path !== "bundles/react/react.tgz");

		expect(updatesBetween(bundle, after).removed).toEqual(["bundles/react/react.tgz"]);
	});

	/* The store keeps every directory it was told about, so removing both files under
	   `bundles/react` leaves two empty folders. Naming the topmost emptied directory removes the
	   files and the folders together. */
	it("names the topmost directory that emptied, not the files in it", () => {
		const after = [file("notes-and-things.tgz")];

		expect(updatesBetween(bundle, after).removed).toEqual(["bundles"]);
	});

	it("stops at the directory that still has something in it", () => {
		const before = [...bundle, file("bundles/lodash.tgz")];
		const after = [file("bundles/lodash.tgz"), file("notes-and-things.tgz")];

		expect(updatesBetween(before, after).removed).toEqual(["bundles/react"]);
	});

	// `ROOT_MARK` makes the first segment `∕tmp`. An empty first segment would be a parent of every
	// path, and one removal would take the whole tree.
	it("treats a root outside home as an ordinary first segment", () => {
		const before = [file(`${ROOT_MARK}tmp/out/react.tgz`), file("notes-and-things.tgz")];
		const after = [file("notes-and-things.tgz")];

		expect(updatesBetween(before, after).removed).toEqual([`${ROOT_MARK}tmp`]);
	});

	// A second run into the same `--out` writes the same path with different contents. The tree
	// keeps its shape, so only this report updates the size on the row.
	it("reports a file that is still there at a different size", () => {
		const after = [file("bundles/react/react.tgz", 40), ...bundle.slice(1)];

		expect(updatesBetween(bundle, after)).toEqual({
			added: [],
			removed: [],
			resized: ["bundles/react/react.tgz"],
		});
	});

	it("keeps a rename apart into the two halves it looks like", () => {
		const after = [file("bundles/react/offline.tgz"), ...bundle.slice(1)];
		const updates = updatesBetween(bundle, after);

		expect(updates.added).toEqual(["bundles/react/offline.tgz"]);
		expect(updates.removed).toEqual(["bundles/react/react.tgz"]);
	});
});
