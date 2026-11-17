import { redirect } from "@tanstack/react-router";

import { hasLegacyFragments, stableDocsPath } from "./versions";

type Location = { pathname: string; searchStr: string; hash: string };
type Navigate = (options: { href: string; replace: true }) => Promise<void>;

function entryHref(location: Location): string {
	return `${location.pathname.replace(/\/+$/, "")}${location.searchStr}${location.hash ? `#${location.hash}` : ""}`;
}

export function docsEntrySlugs(location: Location): string[] {
	const href = entryHref(location);
	const target = stableDocsPath(href);
	// HTTP never carries fragments. Render the generic fallback at this entry
	// until the browser can choose the section's owning package from its full URL.
	const defer = !location.hash && hasLegacyFragments(location.pathname.replace(/\/+$/, ""));
	if (target !== href && !defer) throw redirect({ href: target, replace: true });
	return (target.split(/[?#]/)[0] ?? target).slice("/docs".length).split("/").filter(Boolean);
}

export function canonicalizeDocsEntry(location: Location, navigate: Navigate) {
	const href = entryHref(location);
	const target = stableDocsPath(href);
	if (target !== href) return navigate({ href: target, replace: true });
	return undefined;
}
