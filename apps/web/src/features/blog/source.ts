import { loader } from "fumadocs-core/source";
import { pageSchema } from "fumadocs-core/source/schema";
import { defineDocs } from "fumadocs-mdx/macro";
import { z } from "zod";

export const blog = defineDocs({
	dir: "content/blog",
	docs: {
		files: ["__visible_files__"],
		async: true,
		schema: pageSchema.extend({
			description: z.string().min(1),
			date: z.iso.date(),
			author: z.string().min(1),
			draft: z.boolean().optional(),
		}),
	},
});

export const posts = loader({ source: blog.toFumadocsSource(), baseUrl: "/blog" });

export function summaries() {
	return posts
		.getPages()
		.map(({ url, path, data, slugs }) => ({
			slug: slugs.join("/"),
			url,
			path,
			title: data.title,
			description: data.description,
			date: data.date,
			author: data.author,
			draft: data.draft,
		}))
		.toSorted((a, b) => b.date.localeCompare(a.date));
}
