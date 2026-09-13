import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";

export const DOCS_ROUTE = "/docs";

export const docs = defineDocs({
	dir: "content/docs",
	docs: {
		// Loaded on demand rather than pulled into one bundle, so a page costs what
		// that page costs.
		async: true,
	},
});

export const source = loader({
	source: docs.toFumadocsSource(),
	baseUrl: DOCS_ROUTE,
});
