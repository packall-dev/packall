/** The pages outside the docs that a sitemap lists. Runner state lives in the query, so `/run` is listed bare. */
export const SITE_PATHS = ["/", "/run", "/about", "/contact", "/privacy"] as const;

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
