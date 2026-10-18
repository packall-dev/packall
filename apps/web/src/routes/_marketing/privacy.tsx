import { createFileRoute, Link } from "@tanstack/react-router";

import type { PropsWithChildren } from "react";

import { appConfig } from "@/configs/app.config";
import { Code } from "@/design/code";
import { Container } from "@/design/container";
import { LINK_PREVIEWS_PATH, seo } from "@/lib/seo";

export const Route = createFileRoute("/_marketing/privacy")({
	component: PrivacyRoute,
	head: ({ match }) =>
		seo({
			title: `Privacy | ${appConfig.name}`,
			description: `What ${appConfig.name}'s site counts, and what it never sends.`,
			path: match.pathname,
			image: `${LINK_PREVIEWS_PATH}/home.png`,
			imageAlt: `${appConfig.name}: Carry npm packages across an air gap`,
		}),
});

function PrivacyRoute() {
	return (
		<>
			<main className={"flex-1 pt-32 pb-24"} id={"content"}>
				<Container>
					<div className={"mx-auto max-w-3xl"}>
						<h1
							className={
								"text-4xl font-bold tracking-tight text-balance text-terminal-ink"
							}
						>
							Privacy
						</h1>
						<p className={"mt-6 text-base text-pretty text-terminal-dim"}>
							This site counts visits, runs and downloads. It never sees what you
							bundle.
						</p>

						<Section title={"What is counted"}>
							<ul className={"list-disc space-y-2 pl-5"}>
								<li>
									<Strong>A page view:</Strong> the page's path, the site that
									linked to it, and the country, browser, operating system, device
									type, screen size and language it was viewed with. The query and
									fragment are cut from every address first, because on the{" "}
									<Link className={"underline"} to={"/run"}>
										runner
									</Link>{" "}
									the query is your command.
								</li>
								<li>
									<Strong>A run in the runner:</Strong> the command's name,
									whether it succeeded, failed or was interrupted, and which{" "}
									<Code>--layout</Code> it asked for. The name is{" "}
									<Code>packall</Code> or <Code>npmb</Code>. Help, the version and
									a rejected command line are not runs, and are not counted.
								</li>
								<li>
									<Strong>A download from the runner:</Strong> that one happened.
								</li>
							</ul>
							<p>Each one also says which deployment of the site it came from.</p>
						</Section>

						<Section title={"What is never sent"}>
							<p>
								Package names and versions, any other flag or its value, file names
								or contents, registry addresses, credentials, or anything else typed
								into the terminal. Files you attach to the runner never leave the
								tab.
							</p>
						</Section>

						<Section title={"How it is counted"}>
							<p>
								With{" "}
								<a
									className={"underline"}
									href={"https://umami.is"}
									rel={"noreferrer"}
									target={"_blank"}
								>
									Umami Cloud
								</a>
								. It sets no cookies and writes nothing to your browser's storage.
								If your browser sends Do Not Track, nothing is counted. Blocking the
								script breaks nothing on the site.
							</p>
						</Section>

						<Section title={"The CLI sends nothing"}>
							<p>
								Neither <Code>@packall/cli</Code> nor <Code>@packall/npm</Code> has
								telemetry. They talk to the registries you point them at, and to the
								hosts those registries name for a package's files, and nowhere else.
							</p>
						</Section>
					</div>
				</Container>
			</main>
		</>
	);
}

function Section(props: PropsWithChildren<{ title: string }>) {
	const { title, children } = props;

	return (
		<section className={"mt-12"}>
			<h2 className={"text-2xl font-semibold tracking-tight text-balance text-terminal-ink"}>
				{title}
			</h2>
			<div className={"mt-4 space-y-4 text-base text-pretty text-terminal-dim"}>
				{children}
			</div>
		</section>
	);
}

function Strong(props: PropsWithChildren) {
	const { children } = props;

	return <strong className={"font-semibold text-terminal-ink"}>{children}</strong>;
}
