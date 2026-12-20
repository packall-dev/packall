import { createFileRoute } from "@tanstack/react-router";

import { appConfig } from "@/configs/app.config";
import { softwareApplication } from "@/features/discovery";
import { markdownPath } from "@/lib/markdown";
import { absoluteUrl, HOME_PREVIEW, seo } from "@/lib/seo";
import { LandingPage } from "@/pages/landing";

export const Route = createFileRoute("/_marketing/")({
	component: LandingPage,
	head: ({ match }) =>
		seo({
			title: `${appConfig.name} | Offline package bundler for air-gapped networks`,
			description: appConfig.description,
			path: match.pathname,
			...HOME_PREVIEW,
			structuredData: softwareApplication(absoluteUrl),
			markdownPath: markdownPath("/"),
		}),
});
