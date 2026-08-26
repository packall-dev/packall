/**
 * The list of things a run produced.
 *
 * Small enough that the tests are mostly about one decision: re-running the
 * same command into the same `--out` replaces an entry rather than adding a
 * second one, because there is one file at that path and offering two
 * downloads of it is offering a stale one.
 */
import { describe, expect, it, vi } from "vitest";

import type { Artifact } from "../src/features/runner/shell/artifacts";
import { createArtifactStore } from "../src/features/runner/shell/artifacts";

const artifact = (path: string, bytes = 10): Artifact => ({
	path,
	identity: `memfs:${path}`,
	bytes,
	command: "packall react",
	at: new Date(0),
});

describe("createArtifactStore", () => {
	it("starts empty", () => {
		expect(createArtifactStore().list()).toEqual([]);
	});

	it("keeps what a run produced, in the order it was produced", () => {
		const store = createArtifactStore();
		store.add([artifact("/home/user/a.tgz"), artifact("/home/user/b.tgz")]);

		expect(store.list().map((entry) => entry.path)).toEqual([
			"/home/user/a.tgz",
			"/home/user/b.tgz",
		]);
	});

	it("replaces an entry when the same path is written again", () => {
		const store = createArtifactStore();
		store.add([artifact("/home/user/a.tgz", 10)]);
		store.add([artifact("/home/user/a.tgz", 20)]);

		expect(store.list()).toHaveLength(1);
		expect(store.list()[0]?.bytes).toBe(20);
	});

	it("notifies subscribers when the list changes, and not when it does not", () => {
		const store = createArtifactStore();
		const listener = vi.fn<() => void>();
		store.subscribe(listener);

		store.add([]);
		expect(listener).not.toHaveBeenCalled();

		store.add([artifact("/home/user/a.tgz")]);
		expect(listener).toHaveBeenCalledTimes(1);

		store.retain(new Set());
		expect(listener).toHaveBeenCalledTimes(2);

		store.retain(new Set());
		expect(listener).toHaveBeenCalledTimes(2);
	});

	it("drops artifacts whose files are gone, and keeps the rest", () => {
		const store = createArtifactStore();
		store.add([artifact("/home/user/a.tgz"), artifact("/home/user/b.tgz")]);

		store.retain(new Set(["/home/user/b.tgz"]));

		expect(store.list().map((entry) => entry.path)).toEqual(["/home/user/b.tgz"]);
	});

	it("does not churn when everything is still there", () => {
		const store = createArtifactStore();
		store.add([artifact("/home/user/a.tgz")]);

		const before = store.list();
		store.retain(new Set(["/home/user/a.tgz"]));

		expect(store.list()).toBe(before);
	});

	it("follows a file to where it now is, and keeps everything else about it", () => {
		const store = createArtifactStore();
		store.add([artifact("/home/user/a.tgz", 20)]);

		store.move("/home/user/a.tgz", "/home/user/offline.tgz");

		expect(store.list()).toEqual([
			{ ...artifact("/home/user/a.tgz", 20), path: "/home/user/offline.tgz" },
		]);
	});

	it("says nothing about a move it did not make", () => {
		const store = createArtifactStore();
		store.add([artifact("/home/user/a.tgz")]);

		const listener = vi.fn<() => void>();
		store.subscribe(listener);

		store.move("/home/user/notes.txt", "/home/user/renamed.txt");
		store.move("/home/user/a.tgz", "/home/user/a.tgz");

		expect(listener).not.toHaveBeenCalled();
	});

	it("stops notifying once unsubscribed", () => {
		const store = createArtifactStore();
		const listener = vi.fn<() => void>();

		store.subscribe(listener)();
		store.add([artifact("/home/user/a.tgz")]);

		expect(listener).not.toHaveBeenCalled();
	});

	it("hands back the same array until something changes, so React can compare it", () => {
		const store = createArtifactStore();
		store.add([artifact("/home/user/a.tgz")]);

		expect(store.list()).toBe(store.list());
	});
});
