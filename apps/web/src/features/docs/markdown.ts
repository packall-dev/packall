import type { InferPageType } from "fumadocs-core/source";

import { frontMatter } from "@/lib/markdown";
import type { Representation } from "@/lib/negotiation";
import { absoluteUrl } from "@/lib/seo";
import { resolveDocsEntry } from "./entry";
import { source } from "./source";
import { docsScope, packageDefaultsFromTree } from "./versions";

type DocsPage = InferPageType<typeof source>;

/** The `llms.txt` that lists the page at `url`: its package edition's, or the site's. */
export function docsIndexPath(url: string): string {
	const scope = docsScope(url);
	return scope.kind === "package-version"
		? `/docs/${scope.pkg}/versions/${scope.version}/llms.txt`
		: "/llms.txt";
}

/** A docs page as Markdown, headed by front matter that names its canonical URL and its index. */
export async function pageMarkdown(page: DocsPage): Promise<string> {
	const { title, description } = page.data;
	const header = frontMatter({
		title,
		...(description ? { description } : {}),
		url: absoluteUrl(page.url),
		docs_index: absoluteUrl(docsIndexPath(page.url)),
	});
	return `${header}\n# ${title}\n\n${await page.data.getText("processed")}`;
}

/** The Markdown form of the docs URL `url`, following the redirects the HTML follows. */
export async function docsRepresentation(url: URL): Promise<Representation> {
	const defaults = packageDefaultsFromTree(source.getPageTree());
	const location = { pathname: url.pathname, searchStr: url.search, hash: "" };
	const entry = resolveDocsEntry(location, defaults);
	if (entry.kind === "redirect") return { kind: "redirect", href: entry.href };

	const page = source.getPage(entry.slugs);
	if (!page) return { kind: "missing" };

	return { kind: "markdown", body: await pageMarkdown(page) };
}
