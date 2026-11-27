import { createFileRoute } from "@tanstack/react-router";

import { llmsTxt } from "@/features/discovery";
import { docsLlms } from "@/features/docs/agent-files";
import { absoluteUrl } from "@/lib/seo";

export const Route = createFileRoute("/llms.txt")({
	server: {
		handlers: {
			GET: async () => {
				const index = await (await docsLlms.serve("/llms.txt"))?.text();
				if (index === undefined) throw new Error("the docs have no llms.txt index");
				// Fumadocs heads the index with the docs' own title, which this file replaces.
				const docsIndex = index.slice(index.indexOf("\n") + 1).trim();

				return new Response(llmsTxt({ url: absoluteUrl, docsIndex }), {
					headers: { "Content-Type": "text/plain; charset=utf-8" },
				});
			},
		},
	},
});
