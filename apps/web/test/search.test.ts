/**
 * The two halves of a query string, and the seam between them.
 *
 * The writer is ours and the reader is the router's, so the test that matters
 * is not either one alone: it is that a link this app writes survives the
 * parser it will actually be read by. `defaultParseSearch` is imported from the
 * router rather than reimplemented here for exactly that reason — a copy of it
 * would agree with us forever, including while being wrong.
 */
import { defaultParseSearch } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { toQueryString, toSearchValues } from "../src/lib/router/search";

/** A link, all the way back to the parameters it was written from. */
const roundTrip = (search: Record<string, string | ReadonlyArray<string>>) =>
	toSearchValues(defaultParseSearch(toQueryString(search)));

describe("toQueryString", () => {
	it("is nothing at all when there is nothing to say", () => {
		expect(toQueryString({})).toBe("");
	});

	it("writes a flag as its own name, with no trailing =", () => {
		expect(toQueryString({ "dry-run": "" })).toBe("?dry-run");
	});

	it("repeats a key rather than encoding a list into one value", () => {
		expect(toQueryString({ spec: ["react@18.2.0", "lodash"] })).toBe(
			"?spec=react@18.2.0&spec=lodash",
		);
	});

	it("keeps the punctuation a spec is made of", () => {
		expect(toQueryString({ spec: ["@babel/core@^7"], out: "./bundles" })).toBe(
			"?spec=@babel/core@%5E7&out=./bundles",
		);
	});

	it("escapes what would otherwise end the parameter", () => {
		expect(toQueryString({ "archive-name": "a&b=c d" })).toBe("?archive-name=a%26b%3Dc%20d");
	});
});

describe("toSearchValues", () => {
	it("undoes the type the parser guessed from the spelling", () => {
		// `timeout=10000` reaches a route as the number 10000 and `verify=false`
		// as the boolean false. A URL carries neither; the flags parse their own.
		expect(toSearchValues({ timeout: 10_000, verify: false })).toEqual({
			timeout: "10000",
			verify: "false",
		});
	});

	it("keeps a list, and the text inside it", () => {
		expect(toSearchValues({ spec: ["react", 18] })).toEqual({ spec: ["react", "18"] });
	});

	it("drops a parameter no URL could have produced, and keeps its neighbours", () => {
		expect(toSearchValues({ layout: "single", broken: { nested: true } })).toEqual({
			layout: "single",
		});
	});
});

describe("a link, through the router's own parser", () => {
	it("arrives as the parameters it was written from", () => {
		const search = {
			spec: ["react@18.2.0", "@babel/core@^7"],
			layout: "single",
			platform: "win32,linux",
			timeout: "30000",
			"dry-run": "",
			"no-optional": "",
			out: "./bundles",
		};

		expect(roundTrip(search)).toEqual(search);
	});

	it("survives the values the parser is most tempted to reinterpret", () => {
		// Every one of these is something qss turns into a non-string on the way
		// in: a number, a boolean, and a leading zero that is not one.
		const search = { timeout: "10000", "archive-name": "007", lockfile: "false" };

		expect(roundTrip(search)).toEqual(search);
	});
});
