import { createFileRoute, Link } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { Rss } from "lucide-react";

import { ProsePage } from "@/design/prose";
import { blogHead, summaries } from "@/features/blog";

const listPosts = createServerFn({ method: "GET" }).handler(() => summaries());
const description = "Release notes and guides for moving packages across networks.";

export const Route = createFileRoute("/_marketing/blog/")({
	loader: () => listPosts(),
	head: () => blogHead("Blog", description, "/blog"),
	component: BlogIndex,
});

function BlogIndex() {
	const posts = Route.useLoaderData();
	return (
		<ProsePage title={"packall blog"} lead={description}>
			<a
				className={
					"mt-5 inline-flex items-center gap-2 text-sm font-medium text-terminal-accent hover:underline"
				}
				href={"/rss.xml"}
			>
				<Rss aria-hidden size={16} />
				Subscribe via RSS
			</a>
			<div className={"mt-10 divide-y divide-terminal-line border-t border-terminal-line"}>
				{posts.length === 0 && (
					<p className={"py-8 text-terminal-dim"}>
						No posts yet. Subscribe to get the first one.
					</p>
				)}
				{posts.map((post) => (
					<article key={post.url} className={"py-8"}>
						<p className={"text-sm text-terminal-dim"}>
							{post.draft && (
								<strong className={"mr-3 text-terminal-accent"}>Draft</strong>
							)}
							<time dateTime={post.date}>{post.date}</time> · {post.author}
						</p>
						<h2
							className={
								"mt-3 text-2xl font-semibold tracking-tight text-terminal-ink"
							}
						>
							<Link
								className={"hover:underline"}
								to={"/blog/$slug"}
								params={{ slug: post.slug }}
							>
								{post.title}
							</Link>
						</h2>
						<p className={"mt-3 text-terminal-dim"}>{post.description}</p>
					</article>
				))}
			</div>
		</ProsePage>
	);
}
