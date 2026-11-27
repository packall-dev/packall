import {
	createFileRoute,
	notFound,
	redirect,
	useNavigate,
	useRouterState,
} from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { useFumadocsLoader } from "fumadocs-core/source/client";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";

import { Suspense, use, useEffect } from "react";

import { appConfig } from "@/configs/app.config";
import { docs, PageFeedback, source, useMDXComponents } from "@/features/docs";
import { canonicalizeDocsEntry, resolveDocsEntry } from "@/features/docs/entry";
import type { DocsLocation } from "@/features/docs/entry";
import { docsPageTitle, packageDefaultsFromTree } from "@/features/docs/versions";
import { DocsFrame } from "@/layouts/docs";
import { LINK_PREVIEWS_PATH, seo } from "@/lib/seo";

export const Route = createFileRoute("/docs/$")({
	component: Page,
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
				<Content path={path} />
			</Suspense>
		</DocsFrame>
	);
}
