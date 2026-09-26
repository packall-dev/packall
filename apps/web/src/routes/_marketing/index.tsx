import { createFileRoute } from "@tanstack/react-router";

import { appConfig } from "@/configs/app.config";
import { LINK_PREVIEWS_PATH, seo } from "@/lib/seo";
import { LandingPage } from "@/pages/landing";

export const Route = createFileRoute("/_marketing/")({
	component: LandingPage,
	head: ({ match }) =>
		seo({
			title: `${appConfig.name} | Carry npm packages across an air gap`,
			description:
				"Bundle npm packages and every dependency into verified tarballs for restricted networks.",
			path: match.pathname,
			image: `${LINK_PREVIEWS_PATH}/home.png`,
			imageAlt: `${appConfig.name}: Carry npm packages across an air gap`,
		}),
});
