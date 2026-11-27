import { createFileRoute } from "@tanstack/react-router";
import { llms } from "fumadocs-core/source";

import { llmsTxt } from "@/features/discovery";
import { source } from "@/features/docs";
import { packageDefaultsFromTree } from "@/features/docs/versions";
import { absoluteUrl } from "@/lib/seo";

const index = llms(source, { renderUrl: (item) => absoluteUrl(item.url) });

export const Route = createFileRoute("/llms.txt")({
	server: {
		handlers: {
			GET: async () => {
				const tree = source.getPageTree();
				const docsIndex = await Promise.all(
					tree.children.map((node) => index.indexNode(node)),
				);

				return new Response(
					llmsTxt({
						url: absoluteUrl,
						editions: packageDefaultsFromTree(tree),
						docsIndex: docsIndex.join("\n"),
					}),
					{ headers: { "Content-Type": "text/plain; charset=utf-8" } },
				);
			},
		},
	},
});
