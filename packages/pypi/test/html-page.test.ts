import { describe, expect, it } from "vitest";

import { readHtmlPage } from "../src/html-page.js";
import type { ProjectPage } from "../src/project-page.js";
import { parseProjectPage } from "../src/project-page.js";
import { simpleIndex } from "../src/simple-index.js";
import { recorded, recordedHtml } from "./fixtures.js";

const PAGE = "https://pypi.test/simple/demo/";
const FILES = "https://files.test/packages/ab/cd";

/** `html` read as `project`'s page, served at `pageUrl`. */
const read = (html: string, pageUrl = PAGE, project = "demo") =>
	parseProjectPage(readHtmlPage(html, project, pageUrl), pageUrl);

/** What `read` gives for a page that has to be read. */
const readPage = (html: string, pageUrl = PAGE, project = "demo") => {
	const result = read(html, pageUrl, project);
	if (result._tag !== "Read") throw new Error(`not read: ${result._tag}`);
	return result;
};

/** A page laid out as pypi.org writes one, around `anchors`. */
const page = (anchors: ReadonlyArray<string>, version = "1.4") =>
	[
		"<!DOCTYPE html>",
		'<html lang="en">',
		"  <head>",
		`    <meta name="pypi:repository-version" content="${version}">`,
		"    <title>Links for demo</title>",
		"  </head>",
		"  <body>",
		"    <h1>Links for demo</h1>",
		...anchors.map((anchor) => `${anchor}<br />`),
		"</body>",
		"</html>",
		"<!--SERIAL 1-->",
	].join("\n");

const anchor = (href: string, attributes = "", text = href.replace(/[#?].*$/, "")) =>
	`<a href="${href}"${attributes}>${text.slice(text.lastIndexOf("/") + 1)}</a>`;

/** Every file the page lists, by name, with its URL. */
const urls = (html: string, pageUrl = PAGE) =>
	Object.fromEntries(
		Object.values(readPage(html, pageUrl).packument.versions).flatMap((manifest) =>
			manifest.dists.map((dist) => [dist.filename, dist.tarball]),
		),
	);

/** Each version a page reads, with its files' fields other than `size`. */
const filesOf = (result: ProjectPage) =>
	Object.values(result.packument.versions).map((manifest) => [
		manifest.version,
		manifest.metadata,
		manifest.dists.map(({ size: _, ...dist }) => dist),
	]);

describe("readHtmlPage", () => {
	it("reads pypi.org's HTML page for requests as its JSON page, without sizes", () => {
		const html = readPage(recordedHtml("requests").page, PAGE, "requests");
		const json = parseProjectPage(JSON.parse(recorded("requests").page), PAGE);
		if (json._tag !== "Read") throw new Error(`not read: ${json._tag}`);
		expect.soft(html.packument.name).toBe("requests");
		expect.soft(filesOf(html)).toEqual(filesOf(json));
		expect.soft(html.sidecars).toEqual(json.sidecars);
		expect.soft(html.sizes.size).toBe(0);
	});

	it("reads back the simple/ index a bundle writes, at the URL it is served from", () => {
		const json = parseProjectPage(JSON.parse(recorded("requests").page), PAGE);
		if (json._tag !== "Read") throw new Error(`not read: ${json._tag}`);
		const manifests = Object.values(json.packument.versions);
		const written = simpleIndex(manifests).find(
			(file) => file.path === "simple/requests/index.html",
		);
		if (written === undefined) throw new Error("no page for requests");
		const served = "http://localhost:8000/simple/requests/";
		const result = readPage(written.contents, served, "requests");
		const [version] = Object.values(result.packument.versions);

		expect.soft(Object.keys(result.packument.versions)).toEqual(["2.32.3"]);
		expect
			.soft(version?.dists.map((dist) => [dist.tarball, dist.hashes]))
			.toEqual(manifests[0]?.dists.map((dist) => [`${served}${dist.filename}`, dist.hashes]));
		expect
			.soft(Object.values(version?.metadata.requiresPython ?? {}))
			.toEqual([">=3.8", ">=3.8"]);
	});

	it.each([
		[
			"the page",
			PAGE,
			"../../files/demo-1.0.tar.gz",
			"https://pypi.test/files/demo-1.0.tar.gz",
		],
		["the page", PAGE, "demo-1.0.tar.gz", `${PAGE}demo-1.0.tar.gz`],
		["the page", PAGE, "/files/demo-1.0.tar.gz", "https://pypi.test/files/demo-1.0.tar.gz"],
		[
			"the page a redirect moved to",
			"https://cdn.test/root/simple/demo/",
			"../../+f/ab/demo-1.0.tar.gz",
			"https://cdn.test/root/+f/ab/demo-1.0.tar.gz",
		],
	])("reads a relative link against %s", (_, pageUrl, href, url) => {
		expect(urls(page([anchor(href)]), pageUrl)).toEqual({ "demo-1.0.tar.gz": url });
	});

	it("reads links against the document's first <base href>, itself read against the page", () => {
		const html = page([anchor("demo-1.0.tar.gz")]).replace(
			"<head>",
			'<head><base target="_self"><base href="../../packages/"><base href="https://other.test/">',
		);

		expect(urls(html)).toEqual({
			"demo-1.0.tar.gz": "https://pypi.test/packages/demo-1.0.tar.gz",
		});
	});

	it("names a file by its URL's last segment, decoded, and not by the anchor's text", () => {
		const html = page([
			`<a href="${FILES}/demo-1.0%2Blocal.tar.gz#sha256=ab">download</a>`,
			`<a href="${FILES}/demo-2.0.tar.gz?token=x&amp;y=1">demo-2.0.tar.gz</a>`,
		]);

		expect(urls(html)).toEqual({
			"demo-1.0+local.tar.gz": `${FILES}/demo-1.0%2Blocal.tar.gz`,
			"demo-2.0.tar.gz": `${FILES}/demo-2.0.tar.gz?token=x&y=1`,
		});
	});

	it.each([
		["sha256", "#sha256=AB12", [{ algorithm: "sha256", digest: "AB12", encoding: "hex" }]],
		["md5", "#md5=ab12", [{ algorithm: "md5", digest: "ab12", encoding: "hex" }]],
		[
			"an upper-case name",
			"#SHA512=ab12",
			[{ algorithm: "sha512", digest: "ab12", encoding: "hex" }],
		],
		["a name hashlib does not guarantee", "#crc32=ab12", []],
		["a digest that is not hex", "#sha256=xyz", []],
		["an egg name", "#egg=demo", []],
		["no fragment", "", []],
	])("reads the file's hash from a fragment with %s", (_, fragment, hashes) => {
		const result = readPage(page([anchor(`${FILES}/demo-1.0.tar.gz${fragment}`)]));
		const [dist] = result.packument.versions["1.0"]?.dists ?? [];

		expect.soft(dist?.hashes).toEqual(hashes);
		expect.soft(dist?.tarball).toBe(`${FILES}/demo-1.0.tar.gz`);
	});

	it.each([
		[
			'data-core-metadata="sha256=ab12"',
			[{ algorithm: "sha256", digest: "ab12", encoding: "hex" }],
		],
		['data-core-metadata="true"', []],
		[
			'data-dist-info-metadata="sha256=cd34"',
			[{ algorithm: "sha256", digest: "cd34", encoding: "hex" }],
		],
		[
			'data-dist-info-metadata="sha256=cd34" data-core-metadata="sha256=ab12"',
			[{ algorithm: "sha256", digest: "ab12", encoding: "hex" }],
		],
		['data-core-metadata="false"', undefined],
		["", undefined],
	])("reads a sidecar from %s", (attributes, sidecar) => {
		const url = `${FILES}/demo-1.0-py3-none-any.whl`;
		const result = readPage(page([anchor(`${url}#sha256=ef56`, ` ${attributes}`)]));

		expect(result.sidecars.get(url)).toEqual(sidecar);
	});

	it.each([
		['data-requires-python="&gt;=3.8"', ">=3.8"],
		['data-requires-python="&lt;4,&gt;=3.8"', "<4,>=3.8"],
		['data-requires-python="&#62;=3.9,&#x21;=3.9.0"', ">=3.9,!=3.9.0"],
		["data-requires-python=' >=3.10 '", ">=3.10"],
		["data-requires-python=~=3.11", "~=3.11"],
		["", ""],
	])("reads requires-python from %s", (attributes, requiresPython) => {
		const url = `${FILES}/demo-1.0.tar.gz`;
		const result = readPage(page([anchor(url, ` ${attributes}`)]));

		expect(result.packument.versions["1.0"]?.metadata.requiresPython[url]).toBe(requiresPython);
	});

	it("reads a version as yanked when each of its files has data-yanked, with a reason or none", () => {
		const yanked = ' data-yanked="Yanked due to conflicts with CVE-2024-35195 mitigation"';
		const result = readPage(
			page([
				anchor(`${FILES}/demo-1.0-py3-none-any.whl`, yanked),
				anchor(`${FILES}/demo-1.0.tar.gz`, " data-yanked"),
				anchor(`${FILES}/demo-2.0-py3-none-any.whl`, yanked),
				anchor(`${FILES}/demo-2.0.tar.gz`),
				anchor(`${FILES}/demo-3.0.tar.gz`, ' data-yanked=""'),
			]),
		);

		expect.soft(result.packument.versions["1.0"]?.metadata.yanked).toBe(true);
		expect.soft(result.packument.versions["2.0"]?.metadata.yanked).toBe(false);
		expect.soft(result.packument.versions["3.0"]?.metadata.yanked).toBe(true);
	});

	it("reads attributes and tags in any case and quoting, as an HTML parser does", () => {
		const html = page([
			`<A HREF='${FILES}/demo-1.0.tar.gz' DATA-REQUIRES-PYTHON=">=3.8">demo-1.0.tar.gz</A>`,
			`<a\nhref=${FILES}/demo-2.0.tar.gz\ndata-yanked>demo-2.0.tar.gz</a>`,
			`<a class=link href="${FILES}/demo-3.0.tar.gz" href="${FILES}/other-3.0.tar.gz">demo-3.0.tar.gz</a>`,
		]);
		const { versions } = readPage(html).packument;

		expect.soft(Object.keys(versions)).toEqual(["1.0", "2.0", "3.0"]);
		expect.soft(versions["1.0"]?.metadata.requiresPython).toEqual({
			[`${FILES}/demo-1.0.tar.gz`]: ">=3.8",
		});
		expect.soft(versions["2.0"]?.metadata.yanked).toBe(true);
		expect.soft(versions["3.0"]?.dists[0].tarball).toBe(`${FILES}/demo-3.0.tar.gz`);
	});

	it.each(["constructor", "__proto__", "toString"])(
		"reads past an element named %s, which no raw-text rule names",
		(name) => {
			const html = page([`<${name}>x</${name}>`, anchor(`${FILES}/demo-1.0.tar.gz`)]);

			expect(urls(html)).toEqual({ "demo-1.0.tar.gz": `${FILES}/demo-1.0.tar.gz` });
		},
	);

	it("leaves out what links to no file of the project", () => {
		const html = page([
			'<a name="top">top</a>',
			anchor("../"),
			anchor(`${FILES}/`),
			anchor(`${FILES}/demo-1.0%2Ftar.gz`),
			anchor(`${FILES}/demo-1.0.exe`),
			anchor(`${FILES}/other-1.0.tar.gz`),
			anchor(`${FILES}/demo-%E0%A4%A.tar.gz`),
			"<!-- <a href='demo-2.0.tar.gz'>demo-2.0.tar.gz</a> -->",
			"<script>document.write('<a href=\"demo-3.0.tar.gz\">x</a>')</script>",
			anchor(`${FILES}/demo-1.0.tar.gz`),
		]);

		expect(urls(html)).toEqual({ "demo-1.0.tar.gz": `${FILES}/demo-1.0.tar.gz` });
	});

	it("reads past a lone < and a comment that <!--> closes at once, as an HTML parser does", () => {
		const html = page(["1 < 2 <!-->", anchor(`${FILES}/demo-1.0.tar.gz`), "<!-- -->"]);

		expect(urls(html)).toEqual({ "demo-1.0.tar.gz": `${FILES}/demo-1.0.tar.gz` });
	});

	it.each([
		["a page with no anchors", page([])],
		["a page that only links elsewhere", page([anchor("../")])],
	])("reads %s as a project with no versions", (_, html) => {
		expect(readPage(html).packument).toEqual({ name: "demo", distTags: {}, versions: {} });
	});

	it.each([
		["an empty body", ""],
		["plain text", "Not Found"],
		["a tag the body ends inside", '<a href="demo-1.0.tar.gz"'],
		["only a comment and a doctype", "<!DOCTYPE html><!-- <a href='demo-1.0.tar.gz'> -->"],
		["a comment that never ends", "<!-- <a href='demo-1.0.tar.gz'>demo-1.0.tar.gz</a>"],
	])("reads %s as not a project page", (_, html) => {
		expect(read(html)).toEqual({ _tag: "Malformed" });
	});

	it.each([
		[
			"no meta tag, which PEP 629 reads as 1.0",
			page([]).replace(/^.*repository-version.*$/m, ""),
			"Read",
		],
		["1.0", page([], "1.0"), "Read"],
		["1.4", page([], "1.4"), "Read"],
		["2.0", page([], "2.0"), "UnsupportedVersion"],
	])("reads a page whose repository version is %s", (_, html, tag) => {
		expect(read(html)._tag).toBe(tag);
	});

	it("names the repository version it does not read", () => {
		expect(read(page([], "2.0"))).toEqual({ _tag: "UnsupportedVersion", version: "2.0" });
	});
});
