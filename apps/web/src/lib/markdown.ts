/** The path of the Markdown file for the page at `url`: `<page>.md`, and `/index.md` for `/`. */
export function markdownPath(url: string): string {
	const page = url.replace(/\/+$/, "");
	return page === "" ? "/index.md" : `${page}.md`;
}

/** The page whose Markdown file `pathname` names, or `undefined` when it names none. */
export function pageOfMarkdownPath(pathname: string): string | undefined {
	if (!pathname.endsWith(".md")) return undefined;
	const page = pathname.slice(0, -".md".length);
	return page === "/index" ? "/" : page;
}

/**
 * A YAML front matter block holding `fields` in order, followed by a blank line. Each value is
 * written as a JSON string, which YAML reads as the same string.
 */
export function frontMatter(fields: Readonly<Record<string, string>>): string {
	const lines = Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
	return ["---", ...lines, "---", ""].join("\n");
}
