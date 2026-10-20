import { describe, expect, it } from "vitest";

import { versionOfFile } from "../src/files.js";
import { parseProjectPage } from "../src/project-page.js";
import { recorded } from "./fixtures.js";

const PAGE = "https://pypi.test/simple/requests/";

const page = (files: ReadonlyArray<unknown>, apiVersion = "1.4") => ({
	meta: { "api-version": apiVersion },
	name: "Requests",
	files,
});

describe("versionOfFile", () => {
	it.each([
		["requests", "requests-2.32.3-py3-none-any.whl", "2.32.3"],
		["requests", "requests-2.32.3-1-py3-none-any.whl", "2.32.3"],
		["requests", "requests-2.32.3.tar.gz", "2.32.3"],
		["python-dateutil", "python-dateutil-2.9.0.tar.gz", "2.9.0"],
		["python-dateutil", "python_dateutil-2.9.0.post0.tar.gz", "2.9.0.post0"],
		["zope.interface", "zope.interface-7.0.zip", "7.0"],
		["requests", "requests-2.32.3.egg", undefined],
		["requests", "other-1.0.tar.gz", undefined],
		["requests", "requests-.tar.gz", undefined],
	])("reads the version of %s in %s as %s", (project, filename, version) => {
		expect(versionOfFile(project, filename)).toBe(version);
	});
});

describe("parseProjectPage", () => {
	it("reads the recorded requests page into one version with both its files", () => {
		const result = parseProjectPage(JSON.parse(recorded("requests").page), PAGE);
		if (result._tag !== "Read") throw new Error(`not read: ${result._tag}`);
		const version = result.packument.versions["2.32.3"];

		expect.soft(result.packument.name).toBe("requests");
		expect.soft(Object.keys(result.packument.versions)).toEqual(["2.32.3"]);
		expect
			.soft(version?.dists.map((dist) => dist.filename))
			.toEqual(["requests-2.32.3-py3-none-any.whl", "requests-2.32.3.tar.gz"]);
		expect.soft(version?.dists[0].hashes).toEqual([
			{
				algorithm: "sha256",
				digest: "70761cfe03c773ceb22aa2f671b4757976145175cdfca038c02654d061d6dcc6",
				encoding: "hex",
			},
		]);
	});

	it("reads a relative URL against the page, and names the project as the page normalizes it", () => {
		const result = parseProjectPage(
			page([{ filename: "requests-1.0.tar.gz", url: "../../files/requests-1.0.tar.gz" }]),
			PAGE,
		);
		if (result._tag !== "Read") throw new Error(`not read: ${result._tag}`);

		expect.soft(result.packument.name).toBe("requests");
		expect
			.soft(result.packument.versions["1.0"]?.dists[0].tarball)
			.toBe("https://pypi.test/files/requests-1.0.tar.gz");
	});

	it("leaves out a file it cannot name, download or place", () => {
		const result = parseProjectPage(
			page([
				{ filename: "requests-1.0.tar.gz" },
				{ url: "https://files.example/requests-1.1.tar.gz" },
				{ filename: "requests-1.2.exe", url: "https://files.example/requests-1.2.exe" },
				{
					filename: "../../../x-1.4-py3-none-any.whl",
					url: "https://files.example/x-1.4-py3-none-any.whl",
				},
				{
					filename: "..\\x-1.5-py3-none-any.whl",
					url: "https://files.example/x-1.5-py3-none-any.whl",
				},
				{
					filename: "requests-1.3.tar.gz",
					url: "https://files.example/requests-1.3.tar.gz",
				},
			]),
			PAGE,
		);

		expect(result._tag === "Read" && Object.keys(result.packument.versions)).toEqual(["1.3"]);
	});

	it.each([
		[{ name: "requests", files: [] }, { _tag: "Malformed" }],
		["<html></html>", { _tag: "Malformed" }],
		[page([], "2.0"), { _tag: "UnsupportedVersion", version: "2.0" }],
	])("refuses %j", (body, problem) => {
		expect(parseProjectPage(body, PAGE)).toEqual(problem);
	});
});
