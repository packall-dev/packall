import { createFileRoute } from "@tanstack/react-router";

import { appConfig } from "@/configs/app.config";
import { LINK_PREVIEWS_PATH, seo } from "@/lib/seo";
import { PrivacyPage } from "@/pages/landing";

export const Route = createFileRoute("/privacy")({
	component: PrivacyPage,
	head: ({ match }) =>
		seo({
			title: `Privacy | ${appConfig.name}`,
			description: `What ${appConfig.name}'s site counts, and what it never sends.`,
			path: match.pathname,
			image: `${LINK_PREVIEWS_PATH}/home.png`,
			imageAlt: `${appConfig.name}: Carry npm packages across an air gap`,
		}),
});
