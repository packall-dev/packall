import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { docsRepresentation } from "@/features/docs/markdown";
import { negotiate } from "@/lib/negotiation";
import type { Representation } from "@/lib/negotiation";
import { landingMarkdown } from "@/pages/landing/markdown";
import { getRouter } from "./router";

let router: ReturnType<typeof getRouter> | undefined;

async function represent(url: URL): Promise<Representation> {
	const pathname = url.pathname.replace(/\/+$/, "") || "/";
	if (pathname === "/") return { kind: "markdown", body: await landingMarkdown() };
	if (pathname === "/docs" || pathname.startsWith("/docs/")) return docsRepresentation(url);

	router ??= getRouter();
	const [, , found] = router.getMatchedRoutes(pathname);
	return found ? { kind: "html-only" } : { kind: "missing" };
}

// The server entry is found by its default export.
// oxlint-disable-next-line import/no-default-export
export default createServerEntry({
	fetch: (request, options) =>
		negotiate({
			request,
			represent,
			render: async (rendered) => handler.fetch(rendered, options),
		}),
});
