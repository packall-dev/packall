/** `<page>.md`, or `/index.md` for `/`. */
export function markdownPath(url: string): string {
	const page = url.replace(/\/+$/, "");
	return page === "" ? "/index.md" : `${page}.md`;
}

export function pageOfMarkdownPath(pathname: string): string | undefined {
	if (!pathname.endsWith(".md")) return undefined;
	const page = pathname.slice(0, -".md".length);
	return page === "/index" ? "/" : page;
}

/** Values are written as JSON strings, which YAML reads unchanged. */
export function frontMatter(fields: Readonly<Record<string, string>>): string {
	const lines = Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
	return ["---", ...lines, "---", ""].join("\n");
}
