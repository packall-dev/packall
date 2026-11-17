import {
	useRouterState,
	createRootRoute,
	HeadContent,
	Outlet,
	Scripts,
} from "@tanstack/react-router";
import { RootProvider } from "fumadocs-ui/provider/tanstack";
import { Toaster } from "sonner";

import type { PropsWithChildren } from "react";

import { iconLinks } from "@/configs/icons.config";
import { docsTag, stableDocsPath } from "@/features/docs/versions";
import { AnalyticsScript } from "@/lib/analytics";
import { TooltipProvider } from "@/ui/components/tooltip";

import appCss from "@/styles/app.css?url";

export const Route = createRootRoute({
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1" },
			{ title: "packall" },
			{
				name: "description",
				content:
					"Bundle npm packages and their complete dependency closure into tarballs you can carry across an air gap.",
			},
		],
		links: [{ rel: "stylesheet", href: appCss }, ...iconLinks],
	}),
	component: RootComponent,
});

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
							options: {
								type: "static",
								defaultTag: docsTag(
									stableDocsPath(
										pathname.startsWith("/docs") ? pathname : "/docs",
									),
								),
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
