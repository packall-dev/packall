import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";

import { docsRepresentation } from "@/features/docs/markdown";
import { negotiate } from "@/lib/negotiation";
import type { Representation } from "@/lib/negotiation";
import { landingMarkdown } from "@/pages/landing/markdown";
import { getRouter } from "./router";

// Registering a start instance replaces the router's default request
// middleware, so the CSRF check on server functions is restated here.
const csrfMiddleware = createCsrfMiddleware({
	filter: (ctx) => ctx.handlerType === "serverFn",
});

let router: ReturnType<typeof getRouter> | undefined;

async function represent(url: URL): Promise<Representation> {
	const pathname = url.pathname.replace(/\/+$/, "") || "/";
	if (pathname === "/") return { kind: "markdown", body: await landingMarkdown() };
	if (pathname === "/docs" || pathname.startsWith("/docs/")) return docsRepresentation(url);

	router ??= getRouter();
	const [, , found] = router.getMatchedRoutes(pathname);
	return found ? { kind: "html-only" } : { kind: "missing" };
}

const markdownMiddleware = createMiddleware().server(async ({ request, next, handlerType }) => {
	if (handlerType !== "router") return next();
	return negotiate({ request, represent, next: async () => (await next()).response });
});

export const startInstance = createStart(() => ({
	requestMiddleware: [csrfMiddleware, markdownMiddleware],
}));
