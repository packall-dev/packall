/**
 * The search index, exported once at build time.
 *
 * Not a search endpoint: it answers with the whole index, and the querying
 * happens in the browser. The pages are static, so a server route that has to
 * be running for the search box to work would be the one thing on this site
 * that needs a server — see `prerender.pages` in `vite.config.ts`, which is
 * what turns this route into a file.
 */
import { createFileRoute } from "@tanstack/react-router";
import { createFromSource } from "fumadocs-core/search/server";

import { source } from "@/features/docs";

const server = createFromSource(source, { language: "english" });

export const Route = createFileRoute("/api/search")({
	server: {
		handlers: {
			GET: () => server.staticGET(),
		},
	},
});
