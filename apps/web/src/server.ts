import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { posts } from "@/features/blog";
import { docsLlms } from "@/features/docs/agent-files";
import { docsRepresentation } from "@/features/docs/markdown";
import { markdownPath, pageOfMarkdownPath } from "@/lib/markdown";
import { markdownFile, negotiate } from "@/lib/negotiation";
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
	if (pathname.startsWith("/blog/")) {
		return posts.getPages().some((post) => post.url === pathname)
			? { kind: "html-only" }
			: { kind: "missing" };
	}
	return matchedRoute(pathname) ? { kind: "html-only" } : { kind: "missing" };
}

/** Answers a page's `.md`, or an edition's `llms.txt` or `llms-full.txt`. */
async function agentFile(request: Request): Promise<Response | undefined> {
	if (!["GET", "HEAD"].includes(request.method)) return undefined;
	const url = new URL(request.url);
	const page = pageOfMarkdownPath(url.pathname);
	if (page !== undefined) {
		const representation = await represent(new URL(`${page}${url.search}`, url));
		return markdownFile({ request, representation, fileOf: markdownPath });
	}
	if (/^\/docs\/.+\/llms(?:-full)?\.txt$/.test(url.pathname)) {
		const response = await docsLlms.serve(url.pathname);
		if (!response || request.method === "GET") return response;
		return new Response(null, { status: response.status, headers: response.headers });
	}
	return undefined;
}

// The server entry is found by its default export.
// oxlint-disable-next-line import/no-default-export
export default createServerEntry({
	fetch: async (request, options) => {
		const file = await agentFile(request);
		if (file) return file;
		if (!isPage(new URL(request.url).pathname)) return handler.fetch(request, options);
		return negotiate({
			request,
			represent,
			render: async (rendered) => handler.fetch(rendered, options),
		});
	},
});
