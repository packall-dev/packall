/**
 * The parts of a router route the sitemap reads. `children` is `unknown` because a route's type
 * leaves out the children the generated route tree attaches to it.
 */
type RouteNode = {
	readonly fullPath: string;
	readonly options: { readonly component?: unknown; readonly staticData?: { sitemap?: false } };
	readonly children?: unknown;
};

/**
 * Every page path in a route tree: routes that render a component, have no path parameters and
 * do not set `staticData.sitemap` to `false`. Server-only routes, such as this sitemap, render
 * nothing and are left out.
 */
export function pagePaths(root: RouteNode): string[] {
	const paths = new Set<string>();
	const visit = (route: RouteNode) => {
		const { fullPath, options } = route;
		if (options.component && options.staticData?.sitemap !== false && !fullPath.includes("$")) {
			paths.add(fullPath);
		}
		if (Array.isArray(route.children)) for (const child of route.children) visit(child);
	};
	visit(root);
	return [...paths];
}

/** A sitemap listing each of `urls` once, in the order given. */
export function sitemapXml(urls: Iterable<string>): string {
	const entries = [...new Set(urls)].map((url) => `\t<url><loc>${escapeXml(url)}</loc></url>`);

	return [
		`<?xml version="1.0" encoding="UTF-8"?>`,
		`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`,
		...entries,
		"</urlset>",
		"",
	].join("\n");
}

/** A `robots.txt` that allows every crawler and names the sitemap. */
export function robotsTxt(sitemapUrl: string): string {
	return ["User-agent: *", "Allow: /", "", `Sitemap: ${sitemapUrl}`, ""].join("\n");
}

function escapeXml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&apos;");
}
