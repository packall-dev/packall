import { absoluteUrl, LINK_PREVIEWS_PATH, seo } from "@/lib/seo";

export { blog, posts, summaries } from "./source";

export function blogHead(title: string, description: string, path: string) {
	const head = seo({
		title: `${title} | packall`,
		description,
		path,
		image: `${LINK_PREVIEWS_PATH}/blog.png`,
		imageAlt: "packall blog",
	});
	return {
		...head,
		links: [
			...head.links,
			{
				rel: "alternate",
				type: "application/rss+xml",
				title: "packall blog",
				href: absoluteUrl("/rss.xml"),
			},
		],
	};
}
