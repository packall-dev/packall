import { describe, expect, it } from "vitest";

import { Layout } from "@packall/core";
import { importGuideSection } from "../src/import-guide.js";

const indexInstructions = (archived: boolean, root: string): string => `## pip

${archived ? "Unpack, then install" : "Install"} from the index. pip reads it from a file URL, which takes an
absolute path:

${archived ? "    tar -xzf <this-bundle>.tgz -C ./bundle\n" : ""}    pip install --index-url file:///<absolute-path>/${root}/simple/ <package>

Every link in the index is relative, so it also works from any web server:

    python -m http.server --directory ./${root} 8000
    pip install --index-url http://<host>:8000/simple/ <package>

## Verifying before import

Every entry in bundle-manifest.json carries the sha256 the index published for its
file, and each file was checked against it at download time.`;

describe("importGuideSection", () => {
	it("describes the simple/ index", () => {
		expect(importGuideSection(Layout.Dir, 2).contents)
			.toBe(`2 PyPI package(s) in a PEP 503 index, each file under the name the index
served it as, beside its project's page:

    simple/index.html
    simple/<normalized-name>/index.html
    simple/<normalized-name>/<file>`);
	});

	it.each([
		[Layout.Dir, false],
		[Layout.Single, true],
		[Layout.PerSpec, true],
	])("installs %s from the index, unpacking it first when archived: %s", (layout, archived) => {
		expect
			.soft(importGuideSection(layout, 2).instructions)
			.toBe(indexInstructions(archived, "bundle"));
		expect
			.soft(importGuideSection(layout, 2, "pypi").instructions)
			.toBe(indexInstructions(archived, "bundle/pypi"));
	});

	it.each([
		[undefined, "./bundle"],
		["pypi", "./bundle/pypi"],
	])("installs flat from the directory the files sit in, under %s", (directory, root) => {
		expect(importGuideSection(Layout.Flat, 2, directory).instructions).toContain(
			`pip install --no-index --find-links ${root} <package>`,
		);
	});
});
