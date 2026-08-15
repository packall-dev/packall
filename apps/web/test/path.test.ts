/**
 * How a path is shown, which decides how it can be searched.
 *
 * The artifact panel filters on the path *as displayed*, so this function is
 * not only cosmetic: matching the raw path instead makes `use`, `home` and
 * `user` match every artifact under the home directory, which reads as a filter
 * that does not work, on text that is not on the screen.
 */
import { describe, expect, it } from "vitest";

import { HOME, shortenHome } from "../src/lib/browser/path";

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
