import { createFileRoute } from "@tanstack/react-router";
import { createSearchAPI } from "fumadocs-core/search/server";
import type { AdvancedIndex } from "fumadocs-core/search/server";

import { posts } from "@/features/blog";
import { source } from "@/features/docs";
import {
	indexablePages,
	packageDefaultsFromTree,
	packageVersionsFromTree,
	searchBreadcrumbs,
	searchIndexTags,
} from "@/features/docs/versions";

const server = createSearchAPI("advanced", {
	language: "english",
	indexes: async () => {
		const tree = source.getPageTree();
		const versionsByPackage = packageVersionsFromTree(tree);
		const defaults = packageDefaultsFromTree(tree);
		const packageSlugs = new Set(Object.keys(versionsByPackage));
		const pages = indexablePages(source.getPages(), packageSlugs);

		return Promise.all(
			[...pages, ...posts.getPages()].map(async (page): Promise<AdvancedIndex> => {
				const tag = searchIndexTags(page.url, versionsByPackage, defaults);
				const breadcrumbs = page.url.startsWith("/blog/")
					? ["Blog"]
					: searchBreadcrumbs(page.url, tree, packageSlugs);
				const loaded = await page.data.load();

				return {
					id: page.url,
					url: page.url,
					title: page.data.title,
					description: page.data.description,
					breadcrumbs,
					structuredData: loaded.structuredData,
					tag,
				};
			}),
		);
	},
});

export const Route = createFileRoute("/api/search")({
	server: {
		handlers: {
			GET: () => server.staticGET(),
		},
	},
});
