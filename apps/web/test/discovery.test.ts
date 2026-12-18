import { describe, expect, it } from "vitest";

import {
	llmsTxt,
	pagePaths,
	robotsTxt,
	sitemapXml,
	softwareApplication,
} from "../src/features/discovery";

const origin = "https://packall.example";
const url = (path: string) => new URL(path, origin).href;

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

type Route = Parameters<typeof pagePaths>[0];
const page = (fullPath: string, options = {}, children?: Route[]): Route => ({
	fullPath,
	options: { component: () => null, ...options },
	children,
});

describe("pagePaths", () => {
	it("lists rendering routes once, without parameters, server-only routes or opt-outs", () => {
		const tree = page("/", {}, [
			page("/", {}, [page("/about"), page("/")]),
			page("/run", {}, [page("/run/configure", { staticData: { sitemap: false } })]),
			page("/docs/$"),
			page("/sitemap.xml", { component: undefined }),
		]);

		expect(pagePaths(tree)).toEqual(["/", "/about", "/run"]);
	});
});

describe("llmsTxt", () => {
	const text = llmsTxt({ url, docsIndex: "- [Introduction](https://packall.example/docs)" });

	it("names no version, so a release leaves it unchanged", () => {
		expect(text).not.toMatch(/\b\d+\.\d+\.\d+\b/);
	});

	it.each(["/run", "/about", "/contact", "/privacy"])("links %s on the site", (path) => {
		expect(text).toContain(`](${url(path)})`);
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
				"https://github.com/packall-dev/packall",
				"https://www.npmjs.com/package/@packall/cli",
			]);
	});

	it("survives JSON", () => {
		expect(JSON.parse(JSON.stringify(data))).toEqual(data);
	});
});
