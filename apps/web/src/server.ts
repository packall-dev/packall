import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { docsRepresentation } from "@/features/docs/markdown";
import { negotiate } from "@/lib/negotiation";
import type { Representation } from "@/lib/negotiation";
import { landingMarkdown } from "@/pages/landing/markdown";
import { getRouter } from "./router";

/** Where TanStack Start serves server functions, defined by its build. */
const serverFnBase: string = import.meta.env.TSS_SERVER_FN_BASE;

let router: ReturnType<typeof getRouter> | undefined;

/** The route the router would answer `pathname` with, if any. */
function matchedRoute(pathname: string) {
	router ??= getRouter();
	const [, , found] = router.getMatchedRoutes(pathname);
	return found;
}

/**
 * Whether `pathname` is a page, or would be one if it existed. Server
 * functions and server routes such as `/api/search` are not: they answer in
 * their own formats, and TanStack owns their dispatch and CSRF checks.
 */
function isPage(pathname: string) {
	if (serverFnBase && pathname.startsWith(serverFnBase)) return false;
	const route = matchedRoute(pathname);
	return route === undefined || route.options.component !== undefined;
}

async function represent(url: URL): Promise<Representation> {
	const pathname = url.pathname.replace(/\/+$/, "") || "/";
	if (pathname === "/") return { kind: "markdown", body: await landingMarkdown() };
	if (pathname === "/docs" || pathname.startsWith("/docs/")) return docsRepresentation(url);
	return matchedRoute(pathname) ? { kind: "html-only" } : { kind: "missing" };
}

// The server entry is found by its default export.
// oxlint-disable-next-line import/no-default-export
export default createServerEntry({
	fetch: async (request, options) => {
		if (!isPage(new URL(request.url).pathname)) return handler.fetch(request, options);
		return negotiate({
			request,
			represent,
			render: async (rendered) => handler.fetch(rendered, options),
		});
	},
});
