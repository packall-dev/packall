import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	RouterContextProvider,
} from "@tanstack/react-router";
import { FrameworkProvider } from "fumadocs-core/framework";
import type { Folder, Root } from "fumadocs-core/page-tree";
import type { VirtualFile } from "fumadocs-core/source";
import { loader } from "fumadocs-core/source";
import { TreeContextProvider, useTabsGroups } from "fumadocs-ui/contexts/tree";
import { getLayoutTabs } from "fumadocs-ui/layouts/shared";
import { RootProvider } from "fumadocs-ui/provider/tanstack";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DocsSearchDialog } from "../src/features/docs/search-dialog";
import {
	compareVersions,
	defaultEdition,
	docsPageTitle,
	docsScope,
	editionNotice,
	packageDefaultsFromTree,
	packageNavigation,
	packageVersionsFromTree,
	resolveLegacyOrPackagePath,
	searchBreadcrumbs,
	searchIndexTags,
	searchTagsForPath,
	versionAnchor,
} from "../src/features/docs/versions";
import { collapsedVersionsTree, DocsFrame, packageTabOptions } from "../src/layouts/docs";

const samplePackages: Record<string, string[]> = {
	cli: ["1.7.0", "1.6.2", "next"],
	core: ["2.4.1", "2.3.0", "2.0.0", "next"],
};

function buildSampleTree(): Root {
	const files: VirtualFile[] = [
		{ type: "page", path: "index.mdx", data: { title: "What is packall?" } },
		{ type: "page", path: "changelog.mdx", data: { title: "Changelog" } },
		{ type: "meta", path: "guides/meta.json", data: { title: "Guides" } },
		{ type: "page", path: "guides/ci.mdx", data: { title: "Running in CI" } },
	];
	for (const [pkg, versions] of Object.entries(samplePackages)) {
		files.push({
			type: "meta",
			path: `${pkg}/meta.json`,
			data: { root: "package", title: `@packall/${pkg}` },
		});
		files.push({ type: "page", path: `${pkg}/changelog.mdx`, data: { title: "Changelog" } });
		for (const version of versions) {
			files.push({
				type: "meta",
				path: `${pkg}/versions/${version}/meta.json`,
				data: {
					root: "version",
					title: version === "next" ? "Next" : version,
					pages: ["...", `[Changelog](/docs/${pkg}/changelog)`],
				},
			});
			files.push({
				type: "page",
				path: `${pkg}/versions/${version}/index.mdx`,
				data: { title: "Overview" },
			});
			files.push({
				type: "meta",
				path: `${pkg}/versions/${version}/api/meta.json`,
				data: { title: "API Reference" },
			});
			files.push({
				type: "page",
				path: `${pkg}/versions/${version}/api/index.mdx`,
				data: { title: `@packall/${pkg}` },
			});
			files.push({
				type: "page",
				path: `${pkg}/versions/${version}/api/node.mdx`,
				data: { title: "node" },
			});
		}
	}
	return loader({
		baseUrl: "/docs",
		source: { files },
		pageTree: { transformers: [packageNavigation] },
	}).getPageTree();
}

function groupsAt(tree: Root, pathname: string, defaults: Readonly<Record<string, string>>) {
	const tabs = getLayoutTabs(tree, packageTabOptions(defaults));
	const captured: ReturnType<typeof useTabsGroups>[] = [];
	function Capture() {
		captured.push(useTabsGroups(tabs));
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

function renderFrame(tree: Root, pathname: string, pageUrl = pathname): string {
	const root = createRootRoute();
	const docs = createRoute({ getParentRoute: () => root, path: "docs/$" });
	const run = createRoute({ getParentRoute: () => root, path: "run" });
	const router = createRouter({
		routeTree: root.addChildren([docs, run]),
		history: createMemoryHistory({ initialEntries: [pathname] }),
		isServer: true,
	});
	return renderToStaticMarkup(
		<RouterContextProvider router={router}>
			<FrameworkProvider
				usePathname={() => pathname}
				useParams={() => ({})}
				useRouter={() => ({ push: () => {}, refresh: () => {} })}
			>
				<RootProvider search={{ enabled: false }}>
					<DocsFrame pageUrl={pageUrl} tree={tree}>
						<div>Article body</div>
					</DocsFrame>
				</RootProvider>
			</FrameworkProvider>
		</RouterContextProvider>,
	);
}

it("sorts semver newest-first and keeps next after released editions", () => {
	expect(["0.9.0", "1.10.0-beta.1", "next", "1.10.0", "1.2.0"].toSorted(compareVersions)).toEqual(
		["1.10.0", "1.10.0-beta.1", "1.2.0", "0.9.0", "next"],
	);
	expect(defaultEdition(["next", "0.4.3", "0.4.4"])).toBe("0.4.4");
	expect(defaultEdition(["next"])).toBe("next");
	expect(defaultEdition([])).toBeUndefined();
	expect(versionAnchor("0.6.0")).toBe("060");
	expect(versionAnchor("0.4.4")).toBe("044");
});

it("resolves legacy paths and bare package entries without rewriting unrelated links", () => {
	const defaults = { cli: "1.7.0", core: "2.4.1" };
	expect(resolveLegacyOrPackagePath("/docs", defaults)).toBe("/docs");
	expect(resolveLegacyOrPackagePath("/docs/cli", defaults)).toBe("/docs/cli/versions/1.7.0");
	expect(resolveLegacyOrPackagePath("/docs/api/core/node?x=1#layers", defaults)).toBe(
		"/docs/core/versions/2.4.1/api/node?x=1#layers",
	);
	expect(resolveLegacyOrPackagePath("/docs/api#run-the-command-itself", defaults)).toBe(
		"/docs/cli/versions/1.7.0/integration#run-the-command-itself",
	);
	expect(resolveLegacyOrPackagePath("/docs/api#build-a-command-of-your-own", defaults)).toBe(
		"/docs/cli/versions/next/integration#build-a-command-of-your-own",
	);
	expect(resolveLegacyOrPackagePath("/docs/changelog/web#044", defaults)).toBe(
		"/docs/changelog#044",
	);
	expect(resolveLegacyOrPackagePath("/docs/cli/changelog", defaults)).toBe("/docs/cli/changelog");
	expect(resolveLegacyOrPackagePath("/run?private#output", defaults)).toBe("/run?private#output");
	expect(resolveLegacyOrPackagePath("cli", defaults)).toBe("cli");
	expect(resolveLegacyOrPackagePath("./cli/next", defaults)).toBe("./cli/next");
});

it("classifies scopes, search tags, and UI scope switchers", () => {
	const slugs = new Set(["cli", "core", "registry-npm"]);
	expect(docsScope("/docs/guides/ci", slugs)).toEqual({ kind: "general" });
	expect(docsScope("/docs/changelog", slugs)).toEqual({ kind: "general" });
	expect(docsScope("/docs/cli/changelog", slugs)).toEqual({ kind: "package-root", pkg: "cli" });
	expect(docsScope("/docs/core/versions/2.4.1/api#layers", slugs)).toEqual({
		kind: "package-version",
		pkg: "core",
		version: "2.4.1",
	});
	const versionsByPackage = { cli: ["1.7.0", "1.6.2", "next"], core: ["2.4.1", "2.3.0", "next"] };
	const defaults = { cli: "1.7.0", core: "2.4.1" };
	expect(searchIndexTags("/docs/guides/ci", versionsByPackage, defaults)).toEqual([
		"general",
		"latest",
	]);
	expect(searchIndexTags("/docs/changelog", versionsByPackage, defaults)).toEqual([
		"general",
		"latest",
	]);
	expect(searchIndexTags("/docs/cli/changelog", versionsByPackage, defaults)).toEqual([
		"latest",
		"cli",
		"cli/1.7.0",
		"cli/1.6.2",
		"cli/next",
	]);
	expect(
		searchIndexTags("/docs/core/versions/2.4.1/api/node", versionsByPackage, defaults),
	).toEqual(["core/2.4.1", "core", "latest"]);
	expect(
		searchIndexTags("/docs/core/versions/next/api/node", versionsByPackage, defaults),
	).toEqual(["core/next", "core"]);

	expect(searchTagsForPath("/docs/core/versions/2.4.1/api")).toEqual({
		defaultTag: "core/2.4.1",
		tags: [
			{ name: "@packall/core 2.4.1", value: "core/2.4.1" },
			{ name: "@packall/core", value: "core" },
			{ name: "Latest", value: "latest" },
			{ name: "General", value: "general" },
		],
	});
	expect(searchTagsForPath("/docs/cli/changelog")).toEqual({
		defaultTag: "cli",
		tags: [
			{ name: "@packall/cli", value: "cli" },
			{ name: "Latest", value: "latest" },
			{ name: "General", value: "general" },
		],
	});
	expect(searchTagsForPath("/docs/changelog")).toEqual({
		defaultTag: "latest",
		tags: [
			{ name: "Latest", value: "latest" },
			{ name: "General", value: "general" },
		],
	});
	expect(searchTagsForPath("/docs/guides/ci")).toEqual({
		defaultTag: "latest",
		tags: [
			{ name: "Latest", value: "latest" },
			{ name: "General", value: "general" },
		],
	});
});

it.each([
	["Getting started", "/docs/getting-started", "Getting started"],
	["Changelog", "/docs/changelog", "Changelog"],
	["Changelog", "/docs/cli/changelog", "Changelog · @packall/cli"],
	["Overview", "/docs/cli/versions/1.7.0", "Overview · @packall/cli 1.7.0"],
	["node", "/docs/core/versions/next/api/node", "node · @packall/core next"],
	["@packall/cli", "/docs/cli/versions/1.7.0/api", "@packall/cli 1.7.0"],
])("titles %s at %s as %s", (title, path, expected) => {
	expect(docsPageTitle(title, path)).toBe(expected);
});

it("builds scope-aware search breadcrumbs for general, package-root, and versioned pages", () => {
	const tree = buildSampleTree();
	const slugs = new Set(Object.keys(samplePackages));
	expect(searchBreadcrumbs("/docs", tree, slugs)).toEqual(["General"]);
	expect(searchBreadcrumbs("/docs/changelog", tree, slugs)).toEqual(["General"]);
	expect(searchBreadcrumbs("/docs/guides/ci", tree, slugs)).toEqual(["General", "Guides"]);
	expect(searchBreadcrumbs("/docs/cli/changelog", tree, slugs)).toEqual(["@packall/cli"]);
	expect(searchBreadcrumbs("/docs/cli/versions/1.7.0", tree, slugs)).toEqual([
		"@packall/cli",
		"1.7.0",
	]);
	expect(searchBreadcrumbs("/docs/cli/versions/1.7.0/api", tree, slugs)).toEqual([
		"@packall/cli",
		"1.7.0",
		"API Reference",
	]);
	expect(searchBreadcrumbs("/docs/cli/versions/next/api/node", tree, slugs)).toEqual([
		"@packall/cli",
		"Next",
		"API Reference",
	]);
});

it("derives package versions and builds distinct canonical and collapsed overview trees", () => {
	const tree = buildSampleTree();
	expect(packageVersionsFromTree(tree)).toEqual({
		cli: ["1.7.0", "1.6.2", "next"],
		core: ["2.4.1", "2.3.0", "2.0.0", "next"],
	});
	const defaults = packageDefaultsFromTree(tree);
	expect(defaults).toEqual({ cli: "1.7.0", core: "2.4.1" });

	const overview = collapsedVersionsTree(tree, defaults);
	// Fumadocs keeps whichever tree it saw first for a root `$id`.
	expect(tree.$id).toBeTruthy();
	expect(overview.$id).not.toBe(tree.$id);

	const overviewCli = overview.children.find(
		(node): node is Folder => node.type === "folder" && node.name === "@packall/cli",
	);
	expect(overviewCli?.root).toBe("package");
	expect(overviewCli?.index?.url).toBe("/docs/cli/versions/1.7.0");
	expect(overviewCli?.children).toEqual([
		expect.objectContaining({
			type: "folder",
			name: "Versions",
			defaultOpen: true,
			children: [
				expect.objectContaining({
					type: "page",
					name: "1.7.0",
					url: "/docs/cli/versions/1.7.0",
				}),
				expect.objectContaining({
					type: "page",
					name: "1.6.2",
					url: "/docs/cli/versions/1.6.2",
				}),
				expect.objectContaining({
					type: "page",
					name: "Next",
					url: "/docs/cli/versions/next",
				}),
			],
		}),
		expect.objectContaining({ type: "page", name: "Changelog", url: "/docs/cli/changelog" }),
	]);

	const rawCli = tree.children.find(
		(node): node is Folder => node.type === "folder" && node.name === "@packall/cli",
	);
	expect(rawCli?.index).toBeUndefined();
	expect(rawCli?.children[0]).toMatchObject({
		type: "folder",
		name: "Versions",
		defaultOpen: true,
	});
	expect(rawCli?.children[1]).toMatchObject({ type: "page", url: "/docs/cli/changelog" });
	expect(JSON.stringify(tree)).toContain("/docs/cli/versions/1.7.0/api/node");
});

it("exposes native dropdown groups accurately for versioned, changelog, and general scopes", () => {
	const tree = buildSampleTree();
	const defaults = packageDefaultsFromTree(tree);
	const overview = collapsedVersionsTree(tree, defaults);

	const versionGroups = groupsAt(tree, "/docs/cli/versions/1.7.0/api/node", defaults);
	expect(versionGroups?.map((group) => group.active?.root)).toEqual(["package", "version"]);
	expect(versionGroups?.[0]?.options.map((option) => option.url).toSorted()).toEqual([
		"/docs/cli/versions/1.7.0",
		"/docs/core/versions/2.4.1",
	]);
	expect(versionGroups?.[1]?.options.map((option) => option.url)).toEqual([
		"/docs/cli/versions/1.7.0/api/node",
		"/docs/cli/versions/1.6.2/api/node",
		"/docs/cli/versions/next/api/node",
	]);

	const changelogGroups = groupsAt(overview, "/docs/cli/changelog", defaults);
	expect(changelogGroups?.map((group) => group.active?.root)).toEqual(["package"]);
	expect(groupsAt(overview, "/docs", defaults)).toEqual([]);
});

it("renders DocsFrame natively across general, changelog, versioned, and deferred scopes", () => {
	const tree = buildSampleTree();

	const generalHtml = renderFrame(tree, "/docs");
	expect(generalHtml).toContain("Article body");
	expect(generalHtml).toContain('href="/docs/cli/versions/1.7.0"');
	expect(generalHtml).not.toContain("[grid-area:tabs]");
	expect(generalHtml).not.toContain("General docs");
	expect(generalHtml).not.toContain("/docs/cli/versions/1.7.0/api/node");

	const changelogHtml = renderFrame(tree, "/docs/cli/changelog");
	expect(changelogHtml).toContain("General docs");
	expect(changelogHtml).toContain("@packall/cli");
	expect(changelogHtml).toContain('href="/docs/cli/versions/1.7.0"');
	expect(changelogHtml).toContain('href="/docs/cli/changelog"');
	expect(changelogHtml).not.toMatch(/<button\b[^>]*>\s*(?:1\.7\.0|1\.6\.2|Next)\s*<\/button>/);
	expect(changelogHtml).not.toContain("/docs/cli/versions/1.7.0/api/node");

	const versionHtml = renderFrame(tree, "/docs/cli/versions/1.7.0/api/node");
	expect(versionHtml).toContain("General docs");
	expect(versionHtml).toContain("@packall/cli");
	expect(versionHtml).toContain("1.7.0");
	expect(versionHtml).toContain("/docs/cli/versions/1.7.0/api/node");

	const deferredApiHtml = renderFrame(tree, "/docs/api", "/docs/core/versions/2.4.1/integration");
	expect(deferredApiHtml).toContain("General docs");
	expect(deferredApiHtml).toContain("@packall/core");
});

it("renders no search dialog footer markup outside the modal when closed", () => {
	const html = renderToStaticMarkup(
		<FrameworkProvider
			usePathname={() => "/docs"}
			useParams={() => ({})}
			useRouter={() => ({ push: () => {}, refresh: () => {} })}
		>
			<DocsSearchDialog
				allowClear
				defaultTag={"latest"}
				onOpenChange={() => {}}
				open={false}
				tags={[
					{ name: "Latest", value: "latest" },
					{ name: "General", value: "general" },
				]}
			/>
		</FrameworkProvider>,
	);
	expect(html).toBe("");
});

describe("editionNotice", () => {
	const tree = buildSampleTree();
	const defaults = packageDefaultsFromTree(tree);

	it.each([
		["/docs/cli/versions/1.6.2/api/node", "outdated", "/docs/cli/versions/1.7.0/api/node"],
		["/docs/cli/versions/next/api", "unreleased", "/docs/cli/versions/1.7.0/api"],
		["/docs/cli/versions/1.6.2/removed", "outdated", "/docs/cli/versions/1.7.0"],
	])("on %s, is %s and links %s", (path, kind, href) => {
		expect(editionNotice(path, tree, defaults)).toMatchObject({
			kind,
			latest: { version: "1.7.0", href },
		});
	});

	it("calls a package's next edition unreleased, and links no release, before its first one", () => {
		expect(
			editionNotice("/docs/cli/versions/next/api", tree, { ...defaults, cli: "next" }),
		).toEqual({ kind: "unreleased", pkg: "cli", version: "next", latest: undefined });
	});

	it.each(["/docs/cli/versions/1.7.0/api", "/docs/cli/changelog", "/docs/guides/ci"])(
		"says nothing on %s",
		(path) => {
			expect(editionNotice(path, tree, defaults)).toBeUndefined();
		},
	);
});

it.each([
	["/docs/cli/versions/next", "This edition documents changes that are not released yet."],
	["/docs/core/versions/2.3.0", "This is the documentation for @packall/core 2.3.0."],
])("on %s, the banner says %s", (pathname, text) => {
	const html = renderFrame(buildSampleTree(), pathname);

	expect.soft(html).toContain(text);
	expect.soft(html).toContain("the latest release");
});

it.each(["/docs/cli/versions/1.7.0", "/docs/cli/changelog", "/docs"])(
	"shows no edition banner on %s",
	(pathname) => {
		expect(renderFrame(buildSampleTree(), pathname)).not.toContain("the latest release");
	},
);

it("puts a visible-on-focus skip link ahead of everything else in the docs", () => {
	const html = renderFrame(buildSampleTree(), "/docs");
	const first = /<(?:a|button)\b[^>]*>/.exec(html)?.[0];

	expect.soft(first).toContain('href="#nd-page"');
	expect.soft(first).toContain("focus:not-sr-only");
});
