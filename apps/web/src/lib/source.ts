/**
 * The documentation content source.
 *
 * `defineDocs` is a build-time macro: the Vite plugin replaces it with the
 * collection it describes, so the content tree is known statically and the
 * pages can be prerendered rather than read at request time.
 */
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
