import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useFumadocsLoader } from "fumadocs-core/source/client";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";

import { Suspense, use } from "react";

import { appConfig } from "@/configs/app.config";
import { docs, PageFeedback, source, useMDXComponents } from "@/features/docs";
import { stableDocsPath } from "@/features/docs/versions";
import { DocsFrame } from "@/layouts/docs";
import { LINK_PREVIEWS_PATH, seo } from "@/lib/seo";

export const Route = createFileRoute("/docs/$")({
	component: Page,
	loader: async ({ params, location }) => {
		const requested = location.pathname.replace(/\/$/, "");
		const stable = stableDocsPath(requested);
		if (stable !== requested)
			throw redirect({
				href: `${stable}${location.searchStr}${location.hash ? `#${location.hash}` : ""}`,
			});
		const slugs = params._splat?.split("/") ?? [];
		const data = await serverLoader({ data: slugs });
		await docs.getPage(data.path)?.preload();
		return data;
	},
	head: ({ loaderData, match }) =>
		seo({
			title: loaderData
				? `${loaderData.title} | ${appConfig.name} docs`
				: `${appConfig.name} documentation`,
			description: loaderData?.description ?? `Documentation for ${appConfig.name}.`,
			path: match.pathname,
			image: `${LINK_PREVIEWS_PATH}/docs.png`,
			imageAlt: `${appConfig.name} documentation: Bundle npm for restricted networks`,
		}),
});

const serverLoader = createServerFn({ method: "GET" })
	.validator((slugs: Array<string>) => slugs)
	.handler(async ({ data: slugs }) => {
		const page = source.getPage(slugs);
		if (!page) throw notFound();

		return {
			path: page.path,
			title: page.data.title,
			description: page.data.description ?? "Documentation for packall.",
			pageTree: await source.serializePageTree(source.getPageTree()),
		};
	});

type ContentProps = {
	path: string;
};

function Content(props: ContentProps) {
	const { path } = props;

	const page = docs.getPage(path);
	if (!page) throw new Error(`unknown page: ${path}`);

	const { toc } = use(page.load());
	const MDX = page.body;
	const feedback = <PageFeedback title={page.title} />;

	return (
		<DocsPage
			tableOfContent={{ footer: feedback }}
			tableOfContentPopover={{ footer: feedback }}
			toc={toc}
		>
			{!page.hidePageHeader && (
				<>
					<DocsTitle>{page.title}</DocsTitle>
					<DocsDescription>{page.description}</DocsDescription>
				</>
			)}
			<DocsBody>
				<MDX
					components={useMDXComponents(
						undefined,
						`/docs/${path.replace(/\.mdx?$/, "").replace(/\/index$/, "")}`,
					)}
				/>
			</DocsBody>
		</DocsPage>
	);
}

function Page() {
	const { path, pageTree } = useFumadocsLoader(Route.useLoaderData());

	return (
		<DocsFrame tree={pageTree}>
			<Suspense>
				<Content path={path} />
			</Suspense>
		</DocsFrame>
	);
}
