import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

import { FrameworkProvider } from "fumadocs-core/framework";
import { findProjection } from "fumadocs-core/page-tree";
import type { VirtualFile } from "fumadocs-core/source";
import { loader } from "fumadocs-core/source";
import { metaSchema } from "fumadocs-core/source/schema";
import { TreeContextProvider, useTabsGroups } from "fumadocs-ui/contexts/tree";
import { getLayoutTabs } from "fumadocs-ui/layouts/shared";
import { renderToStaticMarkup } from "react-dom/server";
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

it.each(["core", "cli", "registry-npm"])(
	"keeps %s API version choices within its package",
	(name) => {
		const files: VirtualFile[] = [];
		for (const pkg of ["core", "cli", "registry-npm"]) {
			const meta = (file: string) =>
				metaSchema.parse(
					JSON.parse(
						readFileSync(
							new URL(`../content/docs/api/${pkg}/${file}`, import.meta.url),
							"utf8",
						),
					),
				);
			files.push({ type: "meta", path: `api/${pkg}/meta.json`, data: meta("meta.json") });
			for (const version of ["0.6.0", "main"]) {
				files.push({
					type: "meta",
					path: `api/${pkg}/${version}/meta.json`,
					data: { ...meta("0.6.0/meta.json"), title: version },
				});
				for (const page of ["index", "node"])
					files.push({
						type: "page",
						path: `api/${pkg}/${version}/${page}.mdx`,
						data: { title: page },
					});
			}
		}
		const tree = loader({ baseUrl: "/docs", source: { files } }).getPageTree();
		const captured: ReturnType<typeof useTabsGroups>[] = [];
		function Capture() {
			captured.push(useTabsGroups(getLayoutTabs(tree)));
			return null;
		}
		renderToStaticMarkup(
			<FrameworkProvider
				usePathname={() => `/docs/api/${name}/0.6.0/node`}
				useParams={() => ({})}
				useRouter={() => ({ push: () => {}, refresh: () => {} })}
			>
				<TreeContextProvider tree={tree}>
					<Capture />
				</TreeContextProvider>
			</FrameworkProvider>,
		);
		const versions = captured[0]?.find((group) => group.active?.root === "package-version");
		expect(versions?.options.map((option) => option.url)).toEqual([
			`/docs/api/${name}/0.6.0/node`,
			`/docs/api/${name}/main/node`,
		]);
	},
);
