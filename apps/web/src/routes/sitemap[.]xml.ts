import { createFileRoute } from "@tanstack/react-router";

import { pagePaths, sitemapXml } from "@/features/discovery";
import { source } from "@/features/docs";
import { indexablePages, packageVersionsFromTree } from "@/features/docs/versions";
import { rootOf } from "@/lib/router";
import { absoluteUrl } from "@/lib/seo";

export const Route = createFileRoute("/sitemap.xml")({
	server: {
		handlers: {
			GET: () => {
				const packageSlugs = new Set(
					Object.keys(packageVersionsFromTree(source.getPageTree())),
				);
				const docs = indexablePages(source.getPages(), packageSlugs).map(
					(page) => page.url,
				);
				const pages = pagePaths(rootOf(Route));

				return new Response(sitemapXml([...pages, ...docs].map(absoluteUrl)), {
					headers: { "Content-Type": "application/xml; charset=utf-8" },
				});
			},
		},
	},
});
