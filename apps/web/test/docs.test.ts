import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

import { findProjection } from "fumadocs-core/page-tree";
import { loader } from "fumadocs-core/source";
import { expect, it } from "vitest";

import { stableDocsPath, editionLink, docsTag } from "../src/features/docs/versions";
import fidelity from "./docs-fidelity.json";

it("resolves legacy URLs explicitly and preserves qualified versions", () => {
	expect(stableDocsPath("/docs")).toBe("/docs/0.6.0");
	expect(stableDocsPath("/docs/api/core/node?find=test#layers")).toBe(
		"/docs/api/core/0.6.0/node?find=test#layers",
	);
	expect(stableDocsPath("/docs/guides/ci")).toBe("/docs/0.6.0/guides/ci");
	expect(stableDocsPath("/docs/api/core/node")).toBe("/docs/api/core/0.6.0/node");
	expect(stableDocsPath("/docs/api/core/0.5.0/node")).toBe("/docs/api/core/0.5.0/node");
	expect(editionLink("/docs/reference/cli#output", "/docs/main/guides/ci")).toBe(
		"/docs/main/reference/cli#output",
	);
	expect(editionLink("/docs/api/cli#flags", "/docs/main/api")).toBe("/docs/api/cli/main#flags");
	expect(editionLink("/run?file=private#output", "/docs/main")).toBe("/run?file=private#output");
	expect(docsTag("/docs/api/core/0.6.0/node")).toBe("api/core/0.6.0");
	expect(docsTag("/docs/main/reference/cli")).toBe("main");
});
it("uses native Fumadocs roots to project the same page between editions", () => {
	const source = loader({
		baseUrl: "/docs",
		source: {
			files: ["main", "0.6.0"].flatMap((version) => [
				{
					type: "meta" as const,
					path: `${version}/meta.json`,
					data: { root: "release", title: version },
				},
				{
					type: "page" as const,
					path: `${version}/guide.mdx`,
					data: { title: "Guide" },
				},
			]),
		},
	});
	const folders = source.getPageTree().children.filter((node) => node.type === "folder");
	const from = folders.find((node) => node.name === "main");
	const to = folders.find((node) => node.name === "0.6.0");
	if (!from || !to) throw new Error("Missing native version roots");
	const page = from.children.find((node) => node.type === "page");
	if (!page || page.type !== "page") throw new Error("Missing page");
	expect(findProjection(from, to, page)?.url).toBe("/docs/0.6.0/guide");
});
it("keeps the pre-setup release bytes immutable and free of live includes or Flags", () => {
	const root = new URL("../content/docs/", import.meta.url);
	for (const [path, hash] of Object.entries(fidelity.files)) {
		const text = readFileSync(new URL(path, root), "utf8").replaceAll("\r\n", "\n");
		expect(createHash("sha256").update(text).digest("hex")).toBe(hash);
		expect(text).not.toMatch(/<include>|<Flags\s/);
	}
	expect(fidelity.base).toBe("ebbd347eff1c9f3157cc23dca7ec7c9dc9403f1d");
	expect(readdirSync(new URL("0.6.0/", root))).toContain("versions.json");
});
