/**
 * How a path is shown, which decides how it can be searched.
 *
 * The artifact panel filters on the path *as displayed*, so this function is
 * not only cosmetic: matching the raw path instead makes `use`, `home` and
 * `user` match every artifact under the home directory, which reads as a filter
 * that does not work, on text that is not on the screen.
 */
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { describe, expect, it, vi } from "vitest";

import {
	HOME,
	layerPath,
	relativeToHome,
	resolveFromHome,
	ROOT_MARK,
	shortenHome,
} from "../src/lib/browser/path";

it("reports artifacts relative to the virtual output directory without process.cwd", () => {
	const path = Effect.runSync(
		Effect.provide(
			Path.Path,
			layerPath(() => HOME + "/work"),
		),
	);
	vi.stubGlobal("process", { platform: "browser" });
	try {
		expect(path.relative(".", "ms@2.1.3.tgz")).toBe("ms@2.1.3.tgz");
		expect(path.relative(HOME, "bundle.tgz")).toBe("work/bundle.tgz");
		expect(path.relative("out", HOME + "/work/out/demo.tgz")).toBe("demo.tgz");
	} finally {
		vi.unstubAllGlobals();
	}
});

describe("shortenHome", () => {
	it("replaces the home directory with the shell's own abbreviation", () => {
		expect(shortenHome(`${HOME}/many/semver-7.5.4.tgz`)).toBe("~/many/semver-7.5.4.tgz");
		expect(shortenHome(HOME)).toBe("~");
	});

	it("leaves a path outside home in full, because that is the interesting case", () => {
		expect(shortenHome("/tmp/bundle.tgz")).toBe("/tmp/bundle.tgz");
		expect(shortenHome("/bundle.tgz")).toBe("/bundle.tgz");
	});

	// `/home/username/…` is not under `/home/user/`, and dropping the separator
	// from the test would let a prefix match claim it.
	it("does not mistake a longer name beginning with the same letters", () => {
		expect(shortenHome(`${HOME}name/bundle.tgz`)).toBe(`${HOME}name/bundle.tgz`);
	});

	it("removes the substrings that would otherwise match everything", () => {
		const shown = shortenHome(`${HOME}/many/react-18.2.0.tgz`);

		expect(shown).not.toContain("user");
		expect(shown).not.toContain("home");
	});
});

/**
 * The form the artifact tree draws, and the way back from it.
 *
 * Paths as you would type them standing in the home directory, which is where
 * the shell starts. It exists to keep `~` out of the tree as a row of its own —
 * a folder nobody made, holding everything, offering to be renamed and deleted
 * like the bundle directories under it.
 */
describe("relativeToHome", () => {
	it("drops the home directory, because the tree hangs everything off it", () => {
		expect(relativeToHome(`${HOME}/bundles/react.tgz`)).toBe("bundles/react.tgz");
		expect(relativeToHome(`${HOME}/react.tgz`)).toBe("react.tgz");
	});

	// The root is what keeps the two apart, and keeping them apart is what
	// makes the way back a question rather than a guess: without it
	// `~/tmp/x.tgz` and `/tmp/x.tgz` are the same row, and one `rm` serves both.
	it("keeps the root of a path outside home, as a mark rather than a separator", () => {
		expect(relativeToHome("/tmp/bundles/react.tgz")).toBe(`${ROOT_MARK}tmp/bundles/react.tgz`);
		expect(relativeToHome(`${HOME}name/react.tgz`)).toBe(`${ROOT_MARK}home/username/react.tgz`);
	});

	// The tree splits a path on its separators, so a path that opens with one
	// has an empty first segment — a nameless folder at the top of the panel
	// with the real root inside it, and an ancestor every other path shares.
	it("never returns a path that opens with a separator", () => {
		for (const path of [`${HOME}/a.tgz`, "/tmp/a.tgz", "/a.tgz"]) {
			expect(relativeToHome(path).startsWith("/")).toBe(false);
		}
	});

	it("round-trips every shape the panel can show", () => {
		for (const path of [
			`${HOME}/bundles/react.tgz`,
			`${HOME}/react.tgz`,
			"/tmp/bundles/react.tgz",
			"/react.tgz",
			`${HOME}name/react.tgz`,
		]) {
			expect(resolveFromHome(relativeToHome(path))).toBe(path);
		}
	});
});
