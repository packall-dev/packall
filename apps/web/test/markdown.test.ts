import { describe, expect, it } from "vitest";

import { frontMatter, markdownPath, pageOfMarkdownPath } from "../src/lib/markdown";

describe("markdownPath and pageOfMarkdownPath", () => {
	it.each([
		["/", "/index.md"],
		["/docs", "/docs.md"],
		["/docs/", "/docs.md"],
		["/docs/cli/versions/0.6.1", "/docs/cli/versions/0.6.1.md"],
	])("%s has its Markdown at %s", (page, file) => {
		expect(markdownPath(page)).toBe(file);
	});

	it.each([
		["/index.md", "/"],
		["/docs.md", "/docs"],
		["/docs/cli/versions/0.6.1.md", "/docs/cli/versions/0.6.1"],
	])("%s is the Markdown of %s", (file, page) => {
		expect(pageOfMarkdownPath(file)).toBe(page);
	});

	it.each(["/docs", "/llms.txt", "/docs/ci.mdx"])("%s is no Markdown file", (path) => {
		expect(pageOfMarkdownPath(path)).toBeUndefined();
	});
});

it("frontMatter writes each field as a quoted string, in order", () => {
	expect(frontMatter({ title: 'Say "hi": now', url: "https://packall.test/" })).toBe(
		["---", 'title: "Say \\"hi\\": now"', 'url: "https://packall.test/"', "---", ""].join("\n"),
	);
});
