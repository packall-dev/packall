import { createFileRoute } from "@tanstack/react-router";

import { appConfig } from "@/configs/app.config";
import { softwareApplication } from "@/features/discovery";
import { markdownPath } from "@/lib/markdown";
import { absoluteUrl, LINK_PREVIEWS_PATH, seo } from "@/lib/seo";
import { LandingPage } from "@/pages/landing";

export const Route = createFileRoute("/_marketing/")({
	component: LandingPage,
	head: ({ match }) =>
		seo({
			title: `${appConfig.name} | Offline npm package bundler for air-gapped networks`,
			description: appConfig.description,
			path: match.pathname,
			image: `${LINK_PREVIEWS_PATH}/home.png`,
			imageAlt: `${appConfig.name}: Carry npm packages across an air gap`,
			structuredData: softwareApplication(absoluteUrl),
			markdownPath: markdownPath("/"),
		}),
});
