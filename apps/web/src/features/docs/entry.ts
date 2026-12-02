import { redirect } from "@tanstack/react-router";

import { hasLegacyFragments, resolveLegacyOrPackagePath } from "./versions";

export type DocsLocation = { pathname: string; searchStr: string; hash: string };
type Navigate = (options: { href: string; replace: true }) => Promise<void>;

function normalizePathname(pathname: string): string {
	return pathname.replace(/\/+$/, "") || "/";
}

function entryHref(location: DocsLocation): string {
	return `${normalizePathname(location.pathname)}${location.searchStr}${location.hash ? `#${location.hash}` : ""}`;
}

export type ResolvedDocsEntry =
	| { readonly kind: "redirect"; readonly href: string }
	| {
			readonly kind: "page";
			readonly slugs: string[];
			readonly canonicalPath: string;
			readonly canonicalize: boolean;
	  };

export function resolveDocsEntry(
	location: DocsLocation,
	defaults: Readonly<Record<string, string>>,
): ResolvedDocsEntry {
	const href = entryHref(location);
	const target = resolveLegacyOrPackagePath(href, defaults);
	// HTTP never carries fragments. Render the generic fallback at this entry
	// until the browser can choose the section's owning package from its full URL.
	const defer = !location.hash && hasLegacyFragments(normalizePathname(location.pathname));
	if (target !== href && !defer) {
		return { kind: "redirect", href: target };
	}
	const canonicalPath = normalizePathname(target.split(/[?#]/)[0] ?? target);
	return {
		kind: "page",
		slugs: canonicalPath.slice("/docs".length).split("/").filter(Boolean),
		canonicalPath,
		canonicalize: target !== href,
	};
}

export function docsEntrySlugs(
	location: DocsLocation,
	defaults: Readonly<Record<string, string>>,
): string[] {
	const resolved = resolveDocsEntry(location, defaults);
	if (resolved.kind === "redirect") throw redirect({ href: resolved.href, replace: true });
	return resolved.slugs;
}

export function canonicalizeDocsEntry(
	location: DocsLocation,
	navigate: Navigate,
	defaults: Readonly<Record<string, string>>,
) {
	const href = entryHref(location);
	const target = resolveLegacyOrPackagePath(href, defaults);
	if (target !== href) return navigate({ href: target, replace: true });
	return undefined;
}
