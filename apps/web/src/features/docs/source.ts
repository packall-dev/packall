import { loader } from "fumadocs-core/source";
import { pageSchema } from "fumadocs-core/source/schema";
import { defineDocs } from "fumadocs-mdx/macro";
import { z } from "zod";

import { packageNavigation } from "./versions";

const DOCS_ROUTE = "/docs";

export const docs = defineDocs({
	dir: "content/docs",
	docs: {
		// Loaded on demand rather than pulled into one bundle, so a page costs what
		// that page costs.
		async: true,
		files: ["__visible_files__"],
		// What a page sends a request that prefers Markdown.
		postprocess: { includeProcessedMarkdown: { headingIds: false } },
		schema: pageSchema.extend({ hidePageHeader: z.boolean().optional() }),
	},
});

export const source = loader({
	source: docs.toFumadocsSource(),
	baseUrl: DOCS_ROUTE,
	pageTree: { transformers: [packageNavigation] },
});
