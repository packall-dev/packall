export type DocsLocation = { pathname: string; searchStr: string; hash: string };

export type ResolvedDocsEntry =
	| { readonly kind: "redirect"; readonly href: string }
	| { readonly kind: "page"; readonly slugs: string[]; readonly canonicalPath: string };

export function resolveDocsEntry(
	location: DocsLocation,
	defaults: Readonly<Record<string, string>>,
): ResolvedDocsEntry {
	const canonicalPath = location.pathname.replace(/\/+$/, "") || "/";
	const slugs = canonicalPath.slice("/docs".length).split("/").filter(Boolean);
	const [pkg] = slugs;
	if (pkg !== undefined && slugs.length === 1 && Object.hasOwn(defaults, pkg)) {
		const hash = location.hash ? `#${location.hash}` : "";
		return {
			kind: "redirect",
			href: `/docs/${pkg}/versions/${defaults[pkg]}${location.searchStr}${hash}`,
		};
	}
	return { kind: "page", slugs, canonicalPath };
}
