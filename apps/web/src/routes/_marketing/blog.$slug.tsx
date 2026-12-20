import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { ProsePage } from "@/design/prose";
import { blog, blogHead, summaries } from "@/features/blog";
import { useMDXComponents } from "@/features/docs";
import { NotFoundPage } from "@/pages/not-found";

const getPost = createServerFn({ method: "GET" })
	.validator((slug: string) => slug)
	.handler(({ data }) => {
		const post = summaries().find((item) => item.slug === data);
		if (!post) throw notFound();
		return post;
	});

export const Route = createFileRoute("/_marketing/blog/$slug")({
	loader: async ({ params }) => {
		const post = await getPost({ data: params.slug });
		await blog.getPage(post.path)?.preload();
		return post;
	},
	head: ({ loaderData }) =>
		loaderData ? blogHead(loaderData.title, loaderData.description, loaderData.url) : {},
	component: BlogPost,
	notFoundComponent: NotFoundPage,
});

function BlogPost() {
	const post = Route.useLoaderData();
	const components = useMDXComponents();
	const page = blog.getPage(post.path);
	if (!page) throw notFound();
	const Body = page.body;
	return (
		<ProsePage
			title={post.title}
			lead={
				<>
					{post.draft && <strong className={"mr-3 text-terminal-accent"}>Draft</strong>}
					<time dateTime={post.date}>{post.date}</time> · {post.author}
				</>
			}
		>
			<article className={"prose mt-10 max-w-none border-y border-terminal-line py-8"}>
				<Body components={components} />
			</article>
			<Link className={"mt-8 inline-block text-terminal-accent hover:underline"} to={"/blog"}>
				← All posts
			</Link>
		</ProsePage>
	);
}
