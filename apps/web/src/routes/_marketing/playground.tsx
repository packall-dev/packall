import { createFileRoute } from "@tanstack/react-router";

import { appConfig } from "@/configs/app";
import { Container } from "@/design/container";
import { Playground } from "@/features/playground";
import { HOME_PREVIEW, seo } from "@/lib/seo";

const description =
	"Explore how packall would group requests and check experimental approvals without running a bundle.";

export const Route = createFileRoute("/_marketing/playground")({
	component: PlaygroundRoute,
	head: ({ match }) =>
		seo({
			title: `Plugin Playground | ${appConfig.name}`,
			description,
			path: match.pathname,
			...HOME_PREVIEW,
		}),
});

function PlaygroundRoute() {
	return (
		<main className={"flex-1 pt-32 pb-24 text-terminal-ink"} id={"content"}>
			<Container>
				<h1 className={"text-4xl font-bold tracking-tight"}>Plugin Playground</h1>
				<p className={"mt-4 text-terminal-dim"}>{description}</p>
				<Playground />
			</Container>
		</main>
	);
}
