import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import type { PackageDist } from "@packall/core";
import { HashEncoding, Layout } from "@packall/core";
import { PypiEcosystem } from "../src/ecosystem.js";
import type { PypiPackument } from "../src/project-page.js";

const pypi = new PypiEcosystem();

const wheel: PackageDist = {
	tarball: "https://files.example/requests-2.32.3-py3-none-any.whl",
	filename: "requests-2.32.3-py3-none-any.whl",
	hashes: [{ algorithm: "sha256", digest: "70761cfe", encoding: HashEncoding.Hex }],
};

const packument: PypiPackument = {
	name: "requests",
	distTags: {},
	versions: Object.fromEntries(
		["2.9.0", "2.10.0", "2.32.3"].map((version) => [
			version,
			{ name: "requests", version, edges: [], metadata: undefined, dists: [wheel] },
		]),
	),
};

describe("parseSpec", () => {
	it.each([
		["requests==2.32.3", "requests", "2.32.3"],
		["  requests == 2.32.3 ", "requests", "2.32.3"],
		["Foo.Bar_Baz==1.0rc1", "Foo.Bar_Baz", "1.0rc1"],
		["torch==2.4.0+cpu", "torch", "2.4.0+cpu"],
	])("reads %j as %s at %s", (text, name, version) => {
		const spec = Result.getOrThrow(pypi.parseSpec(text));

		expect.soft(spec.name).toBe(name);
		expect.soft(spec.selector).toEqual({ _tag: "Exact", version });
		expect.soft(spec.raw).toBe(text);
	});

	it.each([
		"requests",
		"requests>=2.31",
		"requests~=2.32",
		"requests===2.32.3",
		"requests==2.*",
		"requests[socks]==2.32.3",
		'requests==2.32.3; python_version>"3.8"',
		"requests @ https://example.com/requests.whl",
		"requests@2.32.3",
	])("refuses %j as not supported yet", (text) => {
		const result = pypi.parseSpec(text);

		expect(Result.isFailure(result) && result.failure.reason).toBe(
			"only an exact pin such as requests==2.32.3 is supported for PyPI yet",
		);
	});

	it.each([
		["", "spec is empty"],
		["-requests==1.0", '"-requests" is not a valid project name'],
		["requests.==1.0", '"requests." is not a valid project name'],
	])("refuses %j: %s", (text, reason) => {
		const result = pypi.parseSpec(text);

		expect(Result.isFailure(result) && result.failure.reason).toBe(reason);
	});
});

describe("printing", () => {
	it("writes a package and a spec as PEP 508 pins them", () => {
		expect.soft(pypi.formatPackage("requests", "2.32.3")).toBe("requests==2.32.3");
		expect
			.soft(pypi.formatSpec("requests", { _tag: "Exact", version: "2.32.3" }))
			.toBe("requests==2.32.3");
		expect.soft(pypi.fileSafeName("requests", "2.32.3")).toBe("requests==2.32.3");
	});
});

describe("selectVersions", () => {
	it("selects the version an exact pin names", () => {
		const selected = pypi.selectVersions(packument, { _tag: "Exact", version: "2.32.3" });

		expect(Result.getOrThrow(selected)).toEqual(["2.32.3"]);
	});

	it("names the versions there are when the pinned one has no file", () => {
		const selected = pypi.selectVersions(packument, { _tag: "Exact", version: "9.9.9" });

		expect(Result.isFailure(selected) && selected.failure).toMatchObject({
			_tag: "VersionNotFoundError",
			available: ["2.9.0", "2.10.0", "2.32.3"],
		});
	});

	it("refuses a selector no PyPI spec writes", () => {
		const selected = pypi.selectVersions(packument, { _tag: "Tag", tag: "latest" });

		expect(Result.isFailure(selected) && selected.failure._tag).toBe("NoMatchingVersionsError");
	});
});

describe("files", () => {
	it("keeps the file's own name in flat layout", () => {
		expect(pypi.flatFileName("requests", "2.32.3", wheel)).toBe(wheel.filename);
	});

	it("places a file under its project's normalized name in a tree", () => {
		expect(pypi.treePath("Foo.Bar_Baz", wheel)).toBe(`foo-bar-baz/${wheel.filename}`);
	});

	it("records the file's digests by algorithm", () => {
		expect(pypi.manifestEntry(wheel)).toEqual({ hashes: { sha256: "70761cfe" } });
	});

	it.each([Layout.Flat, Layout.Dir])("tells pip how to install %s", (layout) => {
		const { instructions } = pypi.importGuide(layout, 1);

		expect(instructions).toContain("pip install --no-index --find-links");
	});
});

describe("readInputFile", () => {
	it("refuses every file, saying Python input files are not supported yet", () => {
		const result = pypi.readInputFile("requirements.txt");

		expect(Result.isFailure(result) && result.failure.message).toContain(
			"Python input files are not supported yet",
		);
	});
});
