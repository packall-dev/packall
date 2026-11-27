import { createFileRoute } from "@tanstack/react-router";

import { SITE_PATHS, sitemapXml } from "@/features/discovery";
import { source } from "@/features/docs";
import { indexablePages, packageVersionsFromTree } from "@/features/docs/versions";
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

				return new Response(sitemapXml([...SITE_PATHS, ...docs].map(absoluteUrl)), {
					headers: { "Content-Type": "application/xml; charset=utf-8" },
				});
			},
		},
	},
});
