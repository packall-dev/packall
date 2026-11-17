import { createFileRoute } from "@tanstack/react-router";
import { createFromSource } from "fumadocs-core/search/server";

import { source } from "@/features/docs";
import { docsTag } from "@/features/docs/versions";

const server = createFromSource(source, {
	language: "english",
	buildIndex: async (page) => ({
		id: page.url,
		url: page.url,
		title: page.data.title,
		description: page.data.description,
		structuredData: (await page.data.load()).structuredData,
		tag: docsTag(page.url),
	}),
});

export const Route = createFileRoute("/api/search")({
	server: {
		handlers: {
			GET: () => server.staticGET(),
		},
	},
});
