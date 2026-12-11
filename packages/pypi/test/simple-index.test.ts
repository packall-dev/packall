import { describe, expect, it } from "vitest";

import type { PackageDist } from "@packall/core";
import { HashEncoding } from "@packall/core";
import type { PypiManifest } from "../src/project-page.js";
import { simpleIndex, simplePath } from "../src/simple-index.js";

const file = (filename: string, hashes: PackageDist["hashes"] = []): PackageDist => ({
	tarball: `https://files.example/${filename}`,
	filename,
	hashes,
});

const sha256 = (digest: string) => ({ algorithm: "sha256", digest, encoding: HashEncoding.Hex });

const manifest = (
	name: string,
	version: string,
	dists: ReadonlyArray<PackageDist>,
	requiresPython: Readonly<Record<string, string>> = {},
): PypiManifest => {
	const [first, ...rest] = dists;
	if (first === undefined) throw new Error("a version has a file");
	return {
		name,
		version,
		edges: [],
		metadata: { yanked: false, spellings: [version], requiresPython },
		dists: [first, ...rest],
	};
};

const WHEEL = file("requests-2.32.3-py3-none-any.whl", [sha256("70761cfe")]);
const SDIST = file("requests-2.32.3.tar.gz", [sha256("55365417")]);
const IDNA = file("idna-3.20-py3-none-any.whl", [sha256("ab12")]);

/** The page at `path` among `files`. */
const pageAt = (files: ReturnType<typeof simpleIndex>, path: string): string => {
	const found = files.find((each) => each.path === path);
	if (found === undefined) throw new Error(`no page at ${path}`);
	return found.contents;
};

/** Each link's `href` on a page. */
const hrefs = (page: string): ReadonlyArray<string> =>
	[...page.matchAll(/href="([^"]*)"/g)].map((match) => match[1] ?? "");

describe("simpleIndex", () => {
	const files = simpleIndex([
		manifest("requests", "2.32.3", [WHEEL, SDIST], { [WHEEL.tarball]: ">=3.8" }),
		manifest("idna", "3.20", [IDNA]),
	]);

	it("writes a root page and a page for each project, in its normalized name's directory", () => {
		expect(files.map((each) => each.path)).toEqual([
			"simple/index.html",
			"simple/idna/index.html",
			"simple/requests/index.html",
		]);
	});

	it("writes a project's page as PEP 503 and PEP 629 have it", () => {
		expect(pageAt(files, "simple/requests/index.html")).toBe(
			[
				"<!DOCTYPE html>",
				"<html>",
				"<head>",
				'<meta name="pypi:repository-version" content="1.0">',
				"<title>Links for requests</title>",
				"</head>",
				"<body>",
				"<h1>Links for requests</h1>",
				'<a href="requests-2.32.3-py3-none-any.whl#sha256=70761cfe" data-requires-python="&gt;=3.8">requests-2.32.3-py3-none-any.whl</a><br>',
				'<a href="requests-2.32.3.tar.gz#sha256=55365417">requests-2.32.3.tar.gz</a><br>',
				"</body>",
				"</html>",
				"",
			].join("\n"),
		);
	});

	it("links each project's page from the root page by a relative URL", () => {
		expect(hrefs(pageAt(files, "simple/index.html"))).toEqual(["idna/", "requests/"]);
	});

	it("links every file to the place it sits in the tree, relative to the page", () => {
		const base = "file:///bundle/";
		const linked = files
			.filter((each) => each.path !== "simple/index.html")
			.flatMap((page) =>
				hrefs(page.contents).map((href) => {
					const url = new URL(href, `${base}${page.path}`);
					return `${decodeURIComponent(url.pathname.slice("/bundle/".length))}${url.hash}`;
				}),
			);

		expect(linked).toEqual([
			`${simplePath("idna", IDNA)}#sha256=ab12`,
			`${simplePath("requests", WHEEL)}#sha256=70761cfe`,
			`${simplePath("requests", SDIST)}#sha256=55365417`,
		]);
	});

	it("lists every version of a project on its one page, under any spelling of its name", () => {
		const older = file("Foo_Bar-1.0.tar.gz", [sha256("01")]);
		const newer = file("foo_bar-2.0-py3-none-any.whl", [sha256("02")]);
		const index = simpleIndex([
			manifest("Foo_Bar", "1.0", [older]),
			manifest("foo.bar", "2.0", [newer]),
		]);

		expect
			.soft(index.map((each) => each.path))
			.toEqual(["simple/index.html", "simple/foo-bar/index.html"]);
		expect
			.soft(hrefs(pageAt(index, "simple/foo-bar/index.html")))
			.toEqual(["Foo_Bar-1.0.tar.gz#sha256=01", "foo_bar-2.0-py3-none-any.whl#sha256=02"]);
	});

	it.each([
		[
			[sha256("aa"), { algorithm: "sha512", digest: "bb", encoding: HashEncoding.Hex }],
			"#sha256=aa",
		],
		[[{ algorithm: "sha512", digest: "bb", encoding: HashEncoding.Hex }], "#sha512=bb"],
		[
			[
				{ algorithm: "blake2b", digest: "dd", encoding: HashEncoding.Hex },
				{ algorithm: "sha512", digest: "bb", encoding: HashEncoding.Hex },
			],
			"#sha512=bb",
		],
		[[{ algorithm: "blake2b", digest: "dd", encoding: HashEncoding.Hex }], ""],
		[[{ algorithm: "sha512", digest: "u+/=", encoding: HashEncoding.Base64 }], ""],
		[[], ""],
	] as const)("links a file with hashes %j by the fragment %j", (hashes, fragment) => {
		const index = simpleIndex([manifest("demo", "1.0", [file("demo-1.0.tar.gz", hashes)])]);

		expect(hrefs(pageAt(index, "simple/demo/index.html"))).toEqual([
			`demo-1.0.tar.gz${fragment}`,
		]);
	});

	it("keeps a local version's + in a file name pip reads back", () => {
		const local = file("torch-2.5.1+cpu-cp312-cp312-linux_x86_64.whl", [sha256("cc")]);
		const page = pageAt(
			simpleIndex([manifest("torch", "2.5.1+cpu", [local])]),
			"simple/torch/index.html",
		);
		const [href = ""] = hrefs(page);

		expect.soft(href).toBe("torch-2.5.1%2Bcpu-cp312-cp312-linux_x86_64.whl#sha256=cc");
		expect.soft(decodeURIComponent(href.split("#")[0] ?? "")).toBe(local.filename);
	});

	it("writes an empty root page for no packages", () => {
		const index = simpleIndex([]);

		expect.soft(index.map((each) => each.path)).toEqual(["simple/index.html"]);
		expect.soft(hrefs(pageAt(index, "simple/index.html"))).toEqual([]);
	});
});
