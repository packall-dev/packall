import { createFileRoute } from "@tanstack/react-router";
import { Feed } from "feed";

import { summaries } from "@/features/blog";
import { absoluteUrl } from "@/lib/seo";

function getRSS() {
	const link = absoluteUrl("/blog");
	const feed = new Feed({
		title: "packall blog",
		description: "Release notes and guides from packall.",
		id: link,
		link,
		copyright: "packall contributors",
		feedLinks: { rss: absoluteUrl("/rss.xml") },
	});
	for (const post of summaries()) {
		const url = absoluteUrl(post.url);
		feed.addItem({
			id: url,
			title: post.title,
			description: post.description,
			link: url,
			date: new Date(post.date),
			extensions: [
				{
					name: "dc:creator",
					objects: {
						_attributes: { "xmlns:dc": "http://purl.org/dc/elements/1.1/" },
						_text: post.author,
					},
				},
			],
		});
	}
	return feed.rss2();
}

export const Route = createFileRoute("/rss.xml")({
	server: {
		handlers: {
			GET: () =>
				new Response(getRSS(), {
					headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
				}),
		},
	},
});
