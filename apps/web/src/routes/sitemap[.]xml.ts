import { createFileRoute, rootRouteId } from "@tanstack/react-router";
import type { AnyRoute } from "@tanstack/react-router";

import { pagePaths, sitemapXml } from "@/features/discovery";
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
				const pages = pagePaths(rootOf(Route));

				return new Response(sitemapXml([...pages, ...docs].map(absoluteUrl)), {
					headers: { "Content-Type": "application/xml; charset=utf-8" },
				});
			},
		},
	},
});

/** The root of the route tree `route` belongs to, which the router has built by the time a request arrives. */
function rootOf(route: AnyRoute): AnyRoute {
	let current = route;
	while (current.id !== rootRouteId && current.parentRoute) current = current.parentRoute;
	return current;
}
