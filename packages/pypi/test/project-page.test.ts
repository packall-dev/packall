import * as Result from "effect/Result";
import { describe, expect, it, vi } from "vitest";

import { HashEncoding } from "@packall/core";
import { PypiEcosystem } from "../src/ecosystem.js";
import { versionOfFile } from "../src/files.js";
import * as names from "../src/names.js";
import { parseProjectPage } from "../src/project-page.js";
import { recorded } from "./fixtures.js";

const pypi = new PypiEcosystem();

const PAGE = "https://pypi.test/simple/requests/";

/** A page's entry for `filename`, at an absolute URL, with `fields` beside. */
const file = (filename: string, fields: Record<string, unknown> = {}) => ({
	filename,
	url: `https://files.example/${filename}`,
	...fields,
});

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
		["Foo.Bar_Baz", "FOO-._--bar__Baz-1.0-RC1+CPU.TAR.GZ", "1.0-RC1+CPU"],
		["demo", "demo--1.zip", "-1"],
		["demo_", "demo--1.zip", "1"],
		["-demo", "-demo-1.zip", undefined],
		["demo", "demo_-1.zip", undefined],
		["demo", "demoextra-1.zip", undefined],
		["requests", "requests-2.32.3.egg", undefined],
		["requests", "other-1.0.tar.gz", undefined],
		["requests", "requests-.tar.gz", undefined],
	])("reads the version of %s in %s as %s", (project, filename, version) => {
		expect(versionOfFile(project, filename)).toBe(version);
	});

	it.each(["demo", `${"x-".repeat(511)}other`])(
		"bounds the text normalized across all dashes in an sdist name",
		(project) => {
			const filename = `${"x-".repeat(512)}1.tar.gz`;
			using normalize = vi.spyOn(names, "normalizeName");
			expect(versionOfFile(project, filename)).toBeUndefined();
			const normalized = normalize.mock.calls.reduce((sum, [name]) => sum + name.length, 0);
			expect(normalized).toBeLessThanOrEqual(project.length + filename.length);
		},
	);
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

	it("holds every spelling of a version as one, under the first's normal form", () => {
		const result = parseProjectPage(
			{
				...page([
					file("foo-1.0-RC1.tar.gz", { yanked: true }),
					file("foo-1.0rc1-py3-none-any.whl"),
					file("foo-2.0.tar.gz"),
					file("foo-2.0.0-py3-none-any.whl"),
					file("foo-legacy.tar.gz"),
					file("foo-2.0rc1.tar.gz"),
					file("foo-2.0+cpu.tar.gz"),
				]),
				name: "foo",
			},
			PAGE,
		);
		if (result._tag !== "Read") throw new Error(`not read: ${result._tag}`);
		const { versions } = result.packument;

		expect
			.soft(Object.keys(versions))
			.toEqual(["1.0rc1", "2.0", "legacy", "2.0rc1", "2.0+cpu"]);
		expect
			.soft(versions["1.0rc1"]?.dists.map((dist) => dist.filename))
			.toEqual(["foo-1.0-RC1.tar.gz", "foo-1.0rc1-py3-none-any.whl"]);
		expect.soft(versions["1.0rc1"]?.version).toBe("1.0rc1");
		expect.soft(versions["1.0rc1"]?.metadata.yanked).toBe(false);
		expect.soft(versions["2.0"]?.dists).toHaveLength(2);
	});

	it("keeps each spelling for ===, and __proto__ as a version of its own", () => {
		const result = parseProjectPage(
			{
				...page([
					file("foo-1.0-rc.1.tar.gz"),
					file("foo-1.0.tar.gz"),
					file("foo-1.0.0.tar.gz"),
					file("foo-__proto__.tar.gz"),
				]),
				name: "foo",
			},
			PAGE,
		);
		if (result._tag !== "Read") throw new Error(`not read: ${result._tag}`);
		const selectorOf = (text: string) => {
			const parsed = pypi.parseSpec(text);
			if (parsed._tag === "Invalid") throw new Error(parsed.reason);
			return parsed.spec.selector;
		};
		const selecting = (text: string) => {
			const selector = selectorOf(text);
			return pypi.selectVersions(result.packument, selector, {
				all: false,
				includePrerelease: false,
			});
		};
		const select = (text: string) => Result.getOrThrow(selecting(text));
		// The spec that selected a version names its output for `--force-spec`.
		const named = (text: string) => {
			const selector = selectorOf(text);
			return select(text).every((version) => pypi.namesVersion(selector, version));
		};

		expect.soft(select("foo===1.0-rc.1")).toEqual(["1.0rc1"]);
		expect.soft(Result.isFailure(selecting("foo===1.0rc1"))).toBe(true);
		expect.soft(select("foo===1.0.0")).toEqual(["1.0"]);
		expect.soft(select("foo===1.0")).toEqual(["1.0"]);
		expect.soft(select("foo===__proto__")).toEqual(["__proto__"]);
		expect.soft(named("foo===1.0-rc.1")).toBe(true);
		expect.soft(named("foo===1.0.0")).toBe(true);
		expect.soft(named("foo===__proto__")).toBe(true);
		expect.soft(Object.keys(result.packument.versions)).toContain("__proto__");
		expect.soft(Object.getPrototypeOf(result.packument.versions)).toBe(Object.prototype);
		expect.soft(select("foo")).toEqual(["1.0"]);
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

	it("yanks a version whose every file is yanked, and lists the files that have a sidecar, with its digests", () => {
		const result = parseProjectPage(
			page([
				file("requests-1.0-py3-none-any.whl", { yanked: "broken", "core-metadata": true }),
				file("requests-1.0.tar.gz", { yanked: true }),
				file("requests-1.1-py3-none-any.whl", {
					yanked: false,
					"dist-info-metadata": { sha256: "ab" },
				}),
				file("requests-1.1.tar.gz", { yanked: true, "core-metadata": false }),
				file("requests-1.2.tar.gz", { yanked: 7, "core-metadata": "yes" }),
			]),
			PAGE,
		);
		if (result._tag !== "Read") throw new Error(`not read: ${result._tag}`);
		const { versions } = result.packument;

		expect
			.soft(
				[versions["1.0"], versions["1.1"], versions["1.2"]].map((v) => v?.metadata.yanked),
			)
			.toEqual([true, false, false]);
		expect.soft([...result.sidecars]).toEqual([
			["https://files.example/requests-1.0-py3-none-any.whl", []],
			[
				"https://files.example/requests-1.1-py3-none-any.whl",
				[{ algorithm: "sha256", digest: "ab", encoding: HashEncoding.Hex }],
			],
		]);
	});

	it("lists the size the page gives a file, and none that is not a byte count", () => {
		const result = parseProjectPage(
			page([
				file("requests-1.0-py3-none-any.whl", { size: 64_928 }),
				file("requests-1.0.tar.gz", { size: 0 }),
				...[-1, 1.5, "64928"].map((size, at) =>
					file(`requests-1.${at + 1}.tar.gz`, { size }),
				),
				file("requests-1.4.tar.gz"),
			]),
			PAGE,
		);
		if (result._tag !== "Read") throw new Error(`not read: ${result._tag}`);

		expect.soft([...result.sizes]).toEqual([
			["https://files.example/requests-1.0-py3-none-any.whl", 64_928],
			["https://files.example/requests-1.0.tar.gz", 0],
		]);
		expect.soft(Object.keys(result.packument.versions)).toHaveLength(5);
		expect
			.soft(Object.values(result.packument.versions).flatMap((version) => version.dists))
			.toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						filename: "requests-1.0-py3-none-any.whl",
						size: 64_928,
					}),
					expect.not.objectContaining({ size: expect.anything() }),
				]),
			);
	});

	it("keeps the requires-python each file gives by its URL, and none as empty", () => {
		const result = parseProjectPage(
			page([
				file("requests-1.0-py3-none-any.whl", { "requires-python": " >=3.8 " }),
				file("requests-1.0.tar.gz", { "requires-python": ">=3.8" }),
				file("requests-1.0.zip", { "requires-python": 3.8 }),
				file("requests-2.0.tar.gz"),
			]),
			PAGE,
		);
		if (result._tag !== "Read") throw new Error(`not read: ${result._tag}`);

		expect.soft(result.packument.versions["1.0"]?.metadata.requiresPython).toEqual({
			"https://files.example/requests-1.0-py3-none-any.whl": ">=3.8",
			"https://files.example/requests-1.0.tar.gz": ">=3.8",
			"https://files.example/requests-1.0.zip": "",
		});
		expect.soft(result.packument.versions["2.0"]?.metadata.requiresPython).toEqual({
			"https://files.example/requests-2.0.tar.gz": "",
		});
	});

	it("drops unsafe names before recording versions, sidecars or sizes", () => {
		const controls = [
			"\0",
			"\t",
			"\n",
			"\r",
			"\u001b",
			"\u007f",
			"\u009b",
			"\u2028",
			"\u2029",
			"\u202e",
		];
		const result = parseProjectPage(
			page(
				controls.map((control) =>
					file(`requests-1${control}.0.tar.gz`, {
						"core-metadata": true,
						size: 10,
					}),
				),
			),
			PAGE,
		);
		if (result._tag !== "Read") throw new Error(`not read: ${result._tag}`);

		expect.soft(result.packument.versions).toEqual({});
		expect.soft(result.sidecars.size).toBe(0);
		expect.soft(result.sizes.size).toBe(0);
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
