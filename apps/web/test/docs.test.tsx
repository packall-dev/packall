import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { FrameworkProvider } from "fumadocs-core/framework";
import type { VirtualFile } from "fumadocs-core/source";
import { loader } from "fumadocs-core/source";
import { metaSchema } from "fumadocs-core/source/schema";
import { TreeContextProvider, useTabsGroups } from "fumadocs-ui/contexts/tree";
import { getLayoutTabs } from "fumadocs-ui/layouts/shared";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import editions from "../content/package-editions.json" with { type: "json" };
import type { PackageEditions } from "../src/features/docs/versions";
import {
	stableDocsPath,
	editionLink,
	docsPackage,
	docsTag,
	packageNavigation,
} from "../src/features/docs/versions";
import { generalTree, packageTree } from "../src/layouts/docs";
import fidelity from "./docs-fidelity.json";

it("retains the original word spacing in the pre-setup website changelog", () => {
	const text = readFileSync(
		new URL("../content/docs/web/0.4.3/changelog.mdx", import.meta.url),
		"utf8",
	);
	expect(text).toContain("flat` write them loose");
	expect(text).toContain("and `IMPORT.md` is the file");
});

const packages: PackageEditions = {
	cli: {
		default: "1.7.0",
		editions: { "1.7.0": { links: { core: "2.4.1" } }, "1.6.2": { links: { core: "2.3.0" } } },
	},
	core: {
		default: "2.4.1",
		editions: {
			"2.4.1": { links: { cli: "1.7.0" } },
			"2.3.0": { links: { cli: "1.6.2" } },
			"2.0.0": { links: { cli: "1.6.2" } },
			"1.7.0": { links: { cli: "1.6.2" } },
		},
	},
};

function groupsAt(files: readonly VirtualFile[], pathname: string) {
	const tree = loader({
		baseUrl: "/docs",
		source: { files: [...files] },
		pageTree: { transformers: [packageNavigation] },
	}).getPageTree();
	const captured: ReturnType<typeof useTabsGroups>[] = [];
	function Capture() {
		captured.push(useTabsGroups(getLayoutTabs(tree)));
		return null;
	}
	renderToStaticMarkup(
		<FrameworkProvider
			usePathname={() => pathname}
			useParams={() => ({})}
			useRouter={() => ({ push: () => {}, refresh: () => {} })}
		>
			<TreeContextProvider tree={tree}>
				<Capture />
			</TreeContextProvider>
		</FrameworkProvider>,
	);
	return captured[0];
}

function metadata(path: string) {
	return metaSchema.parse(
		JSON.parse(
			readFileSync(new URL(`../content/docs/${path}/meta.json`, import.meta.url), "utf8"),
		),
	);
}

it("keeps general docs unversioned and exposes both native groups inside packages", () => {
	const files: VirtualFile[] = [
		{ type: "page", path: "index.mdx", data: { title: "What is packall?" } },
	];
	for (const [pkg, config] of Object.entries(editions)) {
		files.push({ type: "meta", path: `${pkg}/meta.json`, data: metadata(pkg) });
		files.push({ type: "page", path: `${pkg}/index.mdx`, data: { title: pkg } });
		for (const version of Object.keys(config.editions)) {
			files.push({
				type: "meta",
				path: `${pkg}/${version}/meta.json`,
				data: metadata(`${pkg}/${version}`),
			});
			files.push({ type: "page", path: `${pkg}/${version}/index.mdx`, data: { title: pkg } });
		}
	}
	const destination = stableDocsPath("/docs");
	expect(destination).toBe("/docs");
	expect(groupsAt(files, destination)).toEqual([]);
	const groups = groupsAt(files, stableDocsPath("/docs/cli"));
	expect(groups?.map((group) => group.active?.root)).toEqual(["package", "version"]);
	expect(groups?.[0]?.active?.name).toBe("@packall/cli");
	expect(groups?.[1]?.active?.name).toBe(editions.cli.default);
});

it("resolves package defaults independently and preserves explicit historical links", () => {
	expect(stableDocsPath("/docs", packages)).toBe("/docs");
	expect(stableDocsPath("/docs/cli", packages)).toBe("/docs/cli/1.7.0");
	expect(stableDocsPath("/docs/api/core/node?x=1#layers", packages)).toBe(
		"/docs/core/2.4.1/api/node?x=1#layers",
	);
	expect(editionLink("/docs/api/core/node", "/docs/cli/1.6.2/reference/cli", packages)).toBe(
		"/docs/core/2.3.0/api/node",
	);
	expect(editionLink("/docs/reference/cli", "/docs/cli/1.6.2/guides/ci", packages)).toBe(
		"/docs/cli/1.6.2/reference/cli",
	);
	expect(editionLink("/docs/core/2.0.0/api/node", "/docs/cli/1.6.2", packages)).toBe(
		"/docs/core/2.0.0/api/node",
	);
	expect(editionLink("/run?private#output", "/docs/cli/1.6.2", packages)).toBe(
		"/run?private#output",
	);
	expect(stableDocsPath("/docs/main", packages)).toBe("/docs/main");
	expect(docsTag("/docs/core/2.4.1/api/node")).toBe("core/2.4.1");
	expect(docsTag("/docs")).toBe("general");
	expect(docsTag("/docs/guides/ci", packages)).toBe("general");
	expect(docsPackage("/docs/guides/ci", packages)).toBeUndefined();
	expect(docsPackage("/docs/core/2.4.1/api#layers", packages)).toBe("core");
	expect(editionLink("/docs/api#run-the-command-itself", "/docs/core/2.3.0", packages)).toBe(
		"/docs/cli/1.6.2/integration#run-the-command-itself",
	);
});
it("releasing CLI cannot change core defaults, URLs, cross-links or history", () => {
	const updated = structuredClone(packages);
	const cli = updated.cli;
	if (!cli) throw new Error("Missing CLI");
	cli.default = "1.8.0";
	cli.editions["1.8.0"] = { links: { core: "2.4.1" } };
	expect(stableDocsPath("/docs/cli", updated)).toBe("/docs/cli/1.8.0");
	expect(stableDocsPath("/docs", updated)).toBe("/docs");
	expect(stableDocsPath("/docs/core", updated)).toBe(stableDocsPath("/docs/core", packages));
	expect(updated.core).toEqual(packages.core);
	expect(editionLink("/docs/reference/cli", "/docs/core/2.3.0", updated)).toBe(
		"/docs/cli/1.6.2/reference/cli",
	);
});
it("gives general pages package version links and package pages the full tree", () => {
	const version = editions.cli.default;
	const tree = loader({
		baseUrl: "/docs",
		source: {
			files: [
				{ type: "page", path: "index.mdx", data: { title: "Introduction" } },
				{ type: "meta", path: "cli/meta.json", data: metadata("cli") },
				{ type: "page", path: "cli/index.mdx", data: { title: "@packall/cli" } },
				{
					type: "meta",
					path: `cli/${version}/meta.json`,
					data: metadata(`cli/${version}`),
				},
				{ type: "page", path: `cli/${version}/index.mdx`, data: { title: "Overview" } },
				{ type: "page", path: `cli/${version}/api/node.mdx`, data: { title: "node" } },
			],
		},
		pageTree: { transformers: [packageNavigation] },
	}).getPageTree();

	const general = generalTree(tree);
	const full = packageTree(tree);
	// Fumadocs keeps whichever tree it saw first for a root `$id`.
	expect(general.$id).not.toBe(full.$id);
	const cli = general.children.find((node) => node.type === "folder");
	expect.soft(cli?.type === "folder" && cli.index?.url).toBe(`/docs/cli/${version}`);
	expect
		.soft(cli?.type === "folder" && cli.children)
		.toEqual([
			expect.objectContaining({ type: "page", name: version, url: `/docs/cli/${version}` }),
		]);
	expect.soft(JSON.stringify(full)).toContain(`/docs/cli/${version}/api/node`);
});

it.each(["cli", "core"])(
	"renders native package then version groups with independent %s versions",
	(name) => {
		const files: VirtualFile[] = [];
		for (const [pkg, config] of Object.entries(packages)) {
			files.push({
				type: "meta",
				path: `${pkg}/meta.json`,
				data: { root: "package", title: pkg },
			});
			files.push({ type: "page", path: `${pkg}/index.mdx`, data: { title: pkg } });
			for (const version of Object.keys(config.editions)) {
				files.push({
					type: "meta",
					path: `${pkg}/${version}/meta.json`,
					data: { root: "version", title: version },
				});
				for (const page of ["index", "api/node"])
					files.push({
						type: "page",
						path: `${pkg}/${version}/${page}.mdx`,
						data: { title: page },
					});
			}
		}
		const selected = packages[name];
		if (!selected) throw new Error("Missing package");
		const groups = groupsAt(files, `/docs/${name}/${selected.default}/api/node`);
		expect(groups?.map((group) => group.active?.root)).toEqual(["package", "version"]);
		expect(groups?.[0]?.options.map((option) => option.url).toSorted()).toEqual([
			"/docs/cli",
			"/docs/core",
		]);
		expect(groups?.[1]?.options.map((option) => option.url).toSorted()).toEqual(
			Object.keys(selected.editions)
				.map((version) => `/docs/${name}/${version}/api/node`)
				.toSorted(),
		);
	},
);
it("preserves every pre-setup snapshot's content through URL-only relocation", () => {
	for (const [path, record] of Object.entries(fidelity.files)) {
		// A page's title is its sidebar label, which is navigation, not history.
		let text = readFileSync(new URL(`../content/docs/${path}`, import.meta.url), "utf8")
			.replaceAll("\r\n", "\n")
			.replace(/^(---\n[\s\S]*?)^title: .*\n/m, "$1");
		if ("continuation" in record) {
			const continuation = readFileSync(
				new URL(`../content/docs/${record.continuation}`, import.meta.url),
				"utf8",
			)
				.replaceAll("\r\n", "\n")
				.replace(/^---[\s\S]*?---\n\n/, "");
			text = text.replace(
				"## A different registry",
				continuation + "\n## A different registry",
			);
		}
		const relocated = text.replace(/\/docs(?:\/[\w./-]*)?/g, "/docs/LINK");
		expect(createHash("sha256").update(relocated).digest("hex")).toBe(record.contentSha256);
		expect(text).not.toMatch(/<include>|<Flags\s/);
	}
	expect(fidelity.base).toBe("ebbd347eff1c9f3157cc23dca7ec7c9dc9403f1d");
});
