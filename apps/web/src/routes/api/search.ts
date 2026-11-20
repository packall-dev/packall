import { createFileRoute } from "@tanstack/react-router";
import { createSearchAPI } from "fumadocs-core/search/server";
import type { AdvancedIndex } from "fumadocs-core/search/server";

import { source } from "@/features/docs";
import {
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

		// Skip bare `/docs/<package>` stub pages if any exist so package searches
		// land on real content rather than redirect entries.
		const pages = source
			.getPages()
			.filter((page) => !(page.slugs.length === 1 && packageSlugs.has(page.slugs[0] ?? "")));

		return Promise.all(
			pages.map(async (page): Promise<AdvancedIndex> => {
				const tag = searchIndexTags(page.url, versionsByPackage, defaults);
				const breadcrumbs = searchBreadcrumbs(page.url, tree, packageSlugs);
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
