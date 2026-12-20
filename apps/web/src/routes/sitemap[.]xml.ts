import { createFileRoute } from "@tanstack/react-router";

import { posts } from "@/features/blog";
import { pagePaths, sitemapXml } from "@/features/discovery";
import { source } from "@/features/docs";
import { indexablePages, packageVersionsFromTree } from "@/features/docs/versions";
import { absoluteUrl } from "@/lib/seo";
import { rootRoute } from "@/routes/__root";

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
				const pages = pagePaths(rootRoute).map((path) => path.replace(/\/$/, "") || "/");

				return new Response(
					sitemapXml(
						[...pages, ...docs, ...posts.getPages().map((page) => page.url)].map(
							absoluteUrl,
						),
					),
					{
						headers: { "Content-Type": "application/xml; charset=utf-8" },
					},
				);
			},
		},
	},
});
