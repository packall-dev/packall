import { describe, expect, it } from "vitest";

import { InvalidInputFileError } from "../src/errors.js";
import { parseSpecFile } from "../src/spec-file.js";
import { defined } from "./defined.js";
import { fakeEcosystems } from "./fake-ecosystem.js";

const parse = (content: string) => parseSpecFile("test-input", content, fakeEcosystems);

const namesIn = (content: string) => parse(content).map((spec) => spec.name);

describe("parseSpecFile", () => {
	it("reads one spec per line", () => {
		expect(namesIn("react@18.2.0\nlodash\n@babel/core@^7")).toEqual([
			"react",
			"lodash",
			"@babel/core",
		]);
	});

	it("ignores blank lines and comments", () => {
		expect(
			namesIn(
				[
					"# packages for Q3",
					"",
					"react@18.2.0",
					"  ",
					"// second thoughts",
					"lodash # the good one",
				].join("\n"),
			),
		).toEqual(["react", "lodash"]);
	});

	it("handles CRLF line endings", () => {
		expect(parse("react\r\nlodash\r\n")).toHaveLength(2);
	});

	it("reads an ecosystem prefix on a line", () => {
		const specs = parse("fake:react@18.2.0\nlodash");
		expect.soft(specs.map((spec) => spec.name)).toEqual(["react", "lodash"]);
		expect.soft(defined(specs[0]).raw).toBe("fake:react@18.2.0");
	});

	it("reports every bad line at once, with line numbers", () => {
		const failure = (() => {
			try {
				parse("react@18\nBAD NAME\nlodash\nALSO BAD");
			} catch (error) {
				return error;
			}
			return undefined;
		})();

		expect(failure).toBeInstanceOf(InvalidInputFileError);
		const message = failure instanceof Error ? failure.message : "";
		expect.soft(message).toContain("2 invalid spec(s)");
		expect.soft(message).toContain("line 2");
		expect.soft(message).toContain("line 4");
	});

	it("omits a whole rejected URL and keeps the line number", () => {
		const input = "react\ndemo @ ftp:first last:FAKE_TOKEN@files.example?name=x y&FAKE_QUERY";
		expect(() => parse(input)).toThrow(/<redacted> \(line 2\): use a package name/);
		expect(() => parse(input)).not.toThrow(/FAKE_/);
	});

	it.each([
		["", /empty/],
		["# only a comment\n\n", /no package specs/],
	])("rejects a file with no specs in it (%j)", (content, reason) => {
		expect(() => parse(content)).toThrow(reason);
	});
});
