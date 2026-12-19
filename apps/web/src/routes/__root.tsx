import {
	useRouterState,
	createRootRoute,
	HeadContent,
	Outlet,
	Scripts,
} from "@tanstack/react-router";
import { RootProvider } from "fumadocs-ui/provider/tanstack";
import { Toaster } from "sonner";

import { lazy } from "react";
import type { PropsWithChildren } from "react";

import { appConfig } from "@/configs/app.config";
import { iconLinks } from "@/configs/icons.config";
import { searchTagsForPath } from "@/features/docs/versions";
import { AnalyticsScript } from "@/lib/analytics";
import { NOT_FOUND_TITLE, NotFoundPage } from "@/pages/not-found";
import { TooltipProvider } from "@/ui/components/tooltip";

import appCss from "@/styles/app.css?url";

const DocsSearchDialog = lazy(() =>
	import("@/features/docs/search-dialog").then((mod) => ({ default: mod.DocsSearchDialog })),
);

export const Route = createRootRoute({
	head: ({ match }) => ({
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1" },
			{ title: match._notFound ? NOT_FOUND_TITLE : appConfig.name },
			{ name: "description", content: appConfig.description },
		],
		links: [{ rel: "stylesheet", href: appCss }, ...iconLinks],
	}),
	component: RootComponent,
	notFoundComponent: NotFoundPage,
});

export { Route as rootRoute };

function RootComponent() {
	return (
		<RootDocument>
			<Outlet />
		</RootDocument>
	);
}

function RootDocument(props: PropsWithChildren) {
	const { children } = props;
	const pathname = useRouterState({ select: (state) => state.location.pathname });
	const { defaultTag, tags } = searchTagsForPath(
		pathname.startsWith("/docs") ? pathname : "/docs",
	);

	return (
		// `suppressHydrationWarning` because the theme is applied to <html> before
		// React hydrates, which is the only way to avoid a flash of the wrong one.
		<html suppressHydrationWarning lang={"en"}>
			<head>
				<HeadContent />
				<AnalyticsScript />
			</head>
			<body className={"flex min-h-screen flex-col"}>
				<TooltipProvider>
					{/*
					 * Search runs in the browser against an index fetched once,
					 * rather than against a route that has to be running. The
					 * pages are static; the search box should not be the one
					 * thing on the site that needs a server.
					 */}
					<RootProvider
						search={{
							SearchDialog: DocsSearchDialog,
							preload: false,
							options: {
								defaultTag,
								tags,
								allowClear: true,
							},
						}}
					>
						{children}
						<Toaster richColors position={"bottom-right"} theme={"system"} />
					</RootProvider>
				</TooltipProvider>
				<Scripts />
			</body>
		</html>
	);
}
