import type { VirtualFile } from "fumadocs-core/source";
import { loader } from "fumadocs-core/source";
import { describe, expect, it } from "vitest";

import { docsLlmsOf } from "../src/features/docs/llms";
import { packageNavigation } from "../src/features/docs/versions";
import { absoluteUrl } from "../src/lib/seo";

const versions = ["1.7.0", "1.6.2", "next"];

function sampleDocs() {
	const files: VirtualFile[] = [
		{ type: "page", path: "index.mdx", data: { title: "Introduction", description: "What." } },
		{ type: "meta", path: "cli/meta.json", data: { root: "package", title: "@packall/cli" } },
		{ type: "page", path: "cli/changelog.mdx", data: { title: "Changelog" } },
	];
	for (const version of versions) {
		files.push(
			{
				type: "meta",
				path: `cli/versions/${version}/meta.json`,
				data: {
					root: "version",
					title: version === "next" ? "Next" : version,
					pages: ["...", "[Changelog](/docs/cli/changelog#170)"],
				},
			},
			{
				type: "page",
				path: `cli/versions/${version}/index.mdx`,
				data: { title: "Overview", description: `The command, ${version}.` },
			},
			{
				type: "page",
				path: `cli/versions/${version}/integration.mdx`,
				data: { title: "Integration" },
			},
		);
	}
	const docs = loader({
		baseUrl: "/docs",
		source: { files },
		pageTree: { transformers: [packageNavigation] },
	});
	return docsLlmsOf(docs, async (page) => `# ${page.data.title}`);
}

async function served(path: string) {
	const response = await sampleDocs().serve(path);
	return response?.text();
}

describe("the site's llms.txt", () => {
	it.each([
		[`[@packall/cli 1.7.0 (latest)](${absoluteUrl("/docs/cli/versions/1.7.0/llms.txt")})`],
		[`[@packall/cli 1.6.2](${absoluteUrl("/docs/cli/versions/1.6.2/llms.txt")})`],
		[`[@packall/cli next (unreleased)](${absoluteUrl("/docs/cli/versions/next/llms.txt")})`],
	])("links the edition %s", async (link) => {
		expect(await served("/llms.txt")).toContain(`${link}: The command, `);
	});

	it("links a general page's Markdown file", async () => {
		expect(await served("/llms.txt")).toContain(`[Introduction](${absoluteUrl("/docs.md")})`);
	});

	it("lists no page of an edition", async () => {
		expect(await served("/llms.txt")).not.toContain("Integration");
	});
});

it("an edition's llms.txt is named for it and links its pages' Markdown files", async () => {
	const text = await served("/docs/cli/versions/1.6.2/llms.txt");

	expect.soft(text?.split("\n")[0]).toBe("# @packall/cli 1.6.2");
	expect
		.soft(text)
		.toContain(`[Integration](${absoluteUrl("/docs/cli/versions/1.6.2/integration.md")})`);
	expect.soft(text).not.toContain("1.7.0");
});

it("an edition's llms.txt links a meta.json link's Markdown", async () => {
	expect(await served("/docs/cli/versions/1.6.2/llms.txt")).toContain(
		`[Changelog](${absoluteUrl("/docs/cli/changelog.md")}#170)`,
	);
});

it("an edition's llms-full.txt holds each of its pages", async () => {
	expect(await served("/docs/cli/versions/next/llms-full.txt")).toBe(
		"# Overview\n\n# Integration",
	);
});
