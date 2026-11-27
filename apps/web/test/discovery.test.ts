import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
	llmsTxt,
	PUBLISHED_EDITION,
	robotsTxt,
	sitemapXml,
	softwareApplication,
} from "../src/features/discovery";

const origin = "https://packall.example";
const url = (path: string) => new URL(path, origin).href;
const content = new URL("../content/docs/", import.meta.url);

describe("sitemapXml", () => {
	it("lists each URL once, in order, escaped", () => {
		const xml = sitemapXml([url("/"), url("/docs?a=1&b=2"), url("/")]);

		expect(xml).toBe(
			[
				`<?xml version="1.0" encoding="UTF-8"?>`,
				`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
				`\t<url><loc>https://packall.example/</loc></url>`,
				`\t<url><loc>https://packall.example/docs?a=1&amp;b=2</loc></url>`,
				"</urlset>",
				"",
			].join("\n"),
		);
	});
});

it("robotsTxt allows every crawler and names the sitemap", () => {
	expect(robotsTxt(url("/sitemap.xml"))).toBe(
		"User-agent: *\nAllow: /\n\nSitemap: https://packall.example/sitemap.xml\n",
	);
});

describe("llmsTxt", () => {
	const text = llmsTxt({
		url,
		docsIndex: "- [Introduction](https://packall.example/docs)",
	});
	const docsLinks = [...text.matchAll(/\]\(https:\/\/packall\.example(\/docs[^)]*)\)/g)].map(
		(match) => match[1] ?? "",
	);

	it("links only to pages the committed docs contain", () => {
		expect(docsLinks.length).toBeGreaterThan(5);
		for (const path of docsLinks) {
			const file = path.replace(/^\/docs\/?/, "");
			const names = file === "" ? ["index.mdx"] : [`${file}.mdx`, `${file}/index.mdx`];
			const candidates = names.map((name) => new URL(name, content));
			expect.soft(candidates.some(existsSync), path).toBe(true);
		}
	});

	it.each([
		"cli/versions/{v}/reference/cli",
		"core/versions/{v}/api",
		"registry-npm/versions/{v}/api",
	])("points %s at the published edition", (path) => {
		expect(docsLinks).toContain(`/docs/${path.replace("{v}", PUBLISHED_EDITION)}`);
	});

	it("says which edition it links", () => {
		expect.soft(text).toContain(`Package links point at ${PUBLISHED_EDITION}`);
		expect.soft(text).not.toContain("current release");
	});

	it("ends with the documentation index it was given", () => {
		expect(text.trimEnd().endsWith("- [Introduction](https://packall.example/docs)")).toBe(
			true,
		);
	});
});

describe("softwareApplication", () => {
	const data = softwareApplication(url);

	it("is a SoftwareApplication whose links are absolute", () => {
		expect.soft(data["@type"]).toBe("SoftwareApplication");
		expect.soft(data.url).toBe("https://packall.example/");
		expect.soft(data.publisher.logo).toBe("https://packall.example/apple-touch-icon.png");
		expect
			.soft(data.sameAs)
			.toEqual([
				"https://gitlab.com/yl-packall/packall",
				"https://www.npmjs.com/package/@packall/cli",
			]);
	});

	it("survives JSON", () => {
		expect(JSON.parse(JSON.stringify(data))).toEqual(data);
	});
});
