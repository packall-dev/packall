import type { Representation } from "@/lib/negotiation";
import { resolveDocsEntry } from "./entry";
import { source } from "./source";
import { packageDefaultsFromTree } from "./versions";

/** The Markdown form of the docs URL `url`, following the redirects the HTML follows. */
export async function docsRepresentation(url: URL): Promise<Representation> {
	const defaults = packageDefaultsFromTree(source.getPageTree());
	const location = { pathname: url.pathname, searchStr: url.search, hash: "" };
	const entry = resolveDocsEntry(location, defaults);
	if (entry.kind === "redirect") return { kind: "redirect", href: entry.href };

	const page = source.getPage(entry.slugs);
	if (!page) return { kind: "missing" };

	const body = await page.data.getText("processed");
	return { kind: "markdown", body: `# ${page.data.title} (${page.url})\n\n${body}` };
}
