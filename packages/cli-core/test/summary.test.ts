import { describe, expect, it } from "vitest";

import { quoteArgument } from "../src/summary.js";

describe("quoteArgument", () => {
	it.each([
		["react@^19", "react@^19"],
		["requests~=2.32", "requests~=2.32"],
		["requests==2.32.3", "requests==2.32.3"],
		["requests<3", '"requests<3"'],
		["requests>=2.31", '"requests>=2.31"'],
		["react@>=18", '"react@>=18"'],
		["requests==2.*", '"requests==2.*"'],
		["@babel/core", '"@babel/core"'],
		['a"b', '"a\\"b"'],
		["https://npm.example/$team/", "'https://npm.example/$team/'"],
		["a`b", "'a`b'"],
		['say "$x"', `'say "$x"'`],
	])("writes %s as %s", (argument, written) => {
		expect(quoteArgument(argument)).toBe(written);
	});

	// No one quoting keeps both a single quote and `$` literal in bash and PowerShell alike, so
	// the shell still expands these. This pins the known limit; it is not the output we want.
	it.each([
		["it's $x", `"it's $x"`],
		["team’s $x", '"team’s $x"'],
	])("leaves %s expandable, as %s", (argument, written) => {
		expect(quoteArgument(argument)).toBe(written);
	});
});
