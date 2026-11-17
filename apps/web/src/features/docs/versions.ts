import versions from "../../../content/docs/0.6.0/versions.json" with { type: "json" };

const stableEdition = versions.guides;

export function stableDocsPath(path: string): string {
	const [first, name, version] =
		path
			.split(/[?#]/)[0]
			?.replace(/^\/docs\/?/, "")
			.split("/") ?? [];
	if (first === "main" || first === "next" || /^\d/.test(first ?? "")) return path;
	if (first === "api" && name && Object.hasOwn(versions.packages, name)) {
		if (version === "main" || version === "next" || /^\d/.test(version ?? "")) return path;
		const packageVersion = Object.entries(versions.packages).find(([key]) => key === name)?.[1];
		return path.replace(`/api/${name}`, `/api/${name}/${packageVersion}`);
	}
	return path.replace(/^\/docs/, `/docs/${stableEdition}`);
}

export function docsTag(path: string): string {
	const segments = path.split("/").filter(Boolean);
	return segments[1] === "api" ? segments.slice(1, 4).join("/") : (segments[1] ?? stableEdition);
}

export function editionLink(href: string, path: string): string {
	if (!/^\/docs(?:[/?#]|$)/.test(href)) return href;
	const stable = stableDocsPath(href);
	if (stable === href) return href;
	if (path.startsWith("/docs/main") || /^\/docs\/api\/[^/]+\/main(?:\/|$)/.test(path)) {
		return stable
			.replace(`/docs/${stableEdition}`, "/docs/main")
			.replace(/(\/docs\/api\/[^/]+)\/[^/#?]+/, "$1/main");
	}
	const edition = /^\/docs\/(\d[^/]*)(?:\/|$)/.exec(path)?.[1];
	return edition ? stable.replace(`/docs/${stableEdition}`, `/docs/${edition}`) : stable;
}
