import {
	createFileRoute,
	notFound,
	redirect,
	useNavigate,
	useRouterState,
} from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useFumadocsLoader } from "fumadocs-core/source/client";
import {
	DocsBody,
	DocsDescription,
	DocsPage,
	DocsTitle,
	MarkdownCopyButton,
} from "fumadocs-ui/layouts/docs/page";

import { Suspense, use, useEffect } from "react";

import { appConfig } from "@/configs/app.config";
import { docs, PageFeedback, source, useMDXComponents } from "@/features/docs";
import { canonicalizeDocsEntry, resolveDocsEntry } from "@/features/docs/entry";
import type { DocsLocation } from "@/features/docs/entry";
import { isExperimentalPage } from "@/features/docs/experimental";
import { docsPageTitle, packageDefaultsFromTree } from "@/features/docs/versions";
import { AnnouncementNotice } from "@/features/notices";
import { DocsFrame } from "@/layouts/docs";
import { markdownPath } from "@/lib/markdown";
import { LINK_PREVIEWS_PATH, seo } from "@/lib/seo";
import { NotFoundPage } from "@/pages/not-found";
import { Badge } from "@/ui/components/badge";

export const Route = createFileRoute("/docs/$")({
	component: Page,
	notFoundComponent: NotFoundPage,
	loader: async ({ location }) => {
		const data = await serverLoader({
			data: {
				pathname: location.pathname,
				searchStr: location.searchStr,
				hash: location.hash,
			},
		});
		if ("redirectTo" in data) throw redirect({ href: data.redirectTo, replace: true });
		await docs.getPage(data.path)?.preload();
		return data;
	},
	head: ({ loaderData, match }) =>
		seo({
			...(loaderData
				? {
						title: `${docsPageTitle(loaderData.title, loaderData.canonicalPath)} | ${appConfig.name} docs`,
						description: loaderData.description,
						path: loaderData.canonicalPath,
						markdownPath: markdownPath(loaderData.canonicalPath),
					}
				: {
						title: `${appConfig.name} documentation`,
						description: `Documentation for ${appConfig.name}.`,
						path: match.pathname,
					}),
			image: `${LINK_PREVIEWS_PATH}/docs.png`,
			imageAlt: `${appConfig.name} documentation: Bundle npm for restricted networks`,
		}),
});

const serverLoader = createServerFn({ method: "GET" })
	.validator((location: DocsLocation) => location)
	.handler(async ({ data: location }) => {
		const tree = source.getPageTree();
		const defaults = packageDefaultsFromTree(tree);
		const entry = resolveDocsEntry(location, defaults);
		if (entry.kind === "redirect") {
			return { redirectTo: entry.href };
		}

		const page = source.getPage(entry.slugs);
		if (!page) throw notFound();

		return {
			path: page.path,
			canonicalPath: entry.canonicalPath,
			title: page.data.title,
			description: page.data.description ?? "Documentation for packall.",
			pageTree: await source.serializePageTree(tree),
			defaults,
			canonicalize: entry.canonicalize,
		};
	});

type ContentProps = {
	path: string;
	canonicalPath: string;
};

function Content(props: ContentProps) {
	const { path, canonicalPath } = props;

	const page = docs.getPage(path);
	if (!page) throw new Error(`unknown page: ${path}`);

	const { toc } = use(page.load());
	const MDX = page.body;
	const feedback = <PageFeedback key={canonicalPath} path={canonicalPath} title={page.title} />;

	return (
		<DocsPage
			className={"outline-none"}
			// Lets the skip link move focus here.
			tabIndex={-1}
			tableOfContent={{ footer: feedback }}
			tableOfContentPopover={{
				footer: feedback,
				trigger: {
					className:
						"focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:ring-inset",
				},
			}}
			toc={toc}
		>
			<AnnouncementNotice variant={"row"} />
			{!page.hidePageHeader && (
				<>
					<DocsTitle>{page.title}</DocsTitle>
					<DocsDescription className={"mb-0"}>{page.description}</DocsDescription>
				</>
			)}
			<div className={"flex flex-row items-center gap-2 border-b pb-6"}>
				<MarkdownCopyButton markdownUrl={markdownPath(canonicalPath)} />
				{isExperimentalPage(canonicalPath) && (
					<Badge variant={"outline"}>Experimental</Badge>
				)}
			</div>
			<DocsBody>
				<MDX components={useMDXComponents()} />
			</DocsBody>
		</DocsPage>
	);
}

function Page() {
	const { path, canonicalPath, pageTree, defaults, canonicalize } = useFumadocsLoader(
		Route.useLoaderData(),
	);
	const location = useRouterState({ select: (state) => state.location });
	const navigate = useNavigate();
	useEffect(() => {
		if (!canonicalize) return;
		void canonicalizeDocsEntry(location, navigate, defaults);
	}, [canonicalize, defaults, location, navigate]);

	return (
		<DocsFrame pageUrl={canonicalPath} tree={pageTree}>
			<Suspense>
				<Content canonicalPath={canonicalPath} path={path} />
			</Suspense>
		</DocsFrame>
	);
}
