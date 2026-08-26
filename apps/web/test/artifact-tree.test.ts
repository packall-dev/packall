/**
 * What a change to the artifact list means for the tree already showing one.
 *
 * The tree is told about changes rather than rebuilt from the new list, and the
 * difference is a thing somebody can see: rebuilding takes every folder back to
 * its initial expansion, so a run that wrote one tarball threw open every
 * directory that had been collapsed. This is the arithmetic that replaced it.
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

	/*
	 * The store prunes nothing: a directory it was told about is a directory it
	 * keeps, so removing both files under `bundles/react` one at a time leaves
	 * an empty `bundles/react` and an empty `bundles` above it. Naming the
	 * topmost emptied directory takes the files and the folders together.
	 */
	it("names the topmost directory that emptied, not the files in it", () => {
		const after = [file("notes-and-things.tgz")];

		expect(updatesBetween(bundle, after).removed).toEqual(["bundles"]);
	});

	it("stops at the directory that still has something in it", () => {
		const before = [...bundle, file("bundles/lodash.tgz")];
		const after = [file("bundles/lodash.tgz"), file("notes-and-things.tgz")];

		expect(updatesBetween(before, after).removed).toEqual(["bundles/react"]);
	});

	// A path outside home wears `ROOT_MARK` in place of its leading separator,
	// so its first segment is `∕tmp` rather than the empty string — which every
	// other path would be under, making the first removal anywhere take the
	// whole tree.
	it("treats a root outside home as an ordinary first segment", () => {
		const before = [file(`${ROOT_MARK}tmp/out/react.tgz`), file("notes-and-things.tgz")];
		const after = [file("notes-and-things.tgz")];

		expect(updatesBetween(before, after).removed).toEqual([`${ROOT_MARK}tmp`]);
	});

	// A re-run into the same `--out` writes the same path with different
	// contents. Nothing about the shape of the tree changed, so nothing would
	// repaint, and the row would go on reporting the size of a bundle that is
	// gone.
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
