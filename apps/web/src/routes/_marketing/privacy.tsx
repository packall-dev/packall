import { createFileRoute, Link } from "@tanstack/react-router";

import { appConfig } from "@/configs/app.config";
import { Code } from "@/design/code";
import { ExternalLink, ProsePage, ProseSection, ProseStrong } from "@/design/prose";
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
		<ProsePage
			title={"Privacy"}
			lead={
				"This site counts visits, runs, downloads, and whether a docs page helped. It never sees what you run."
			}
		>
			<ProseSection title={"What is counted"}>
				<ul className={"list-disc space-y-2 pl-5"}>
					<li>
						<ProseStrong>A page view:</ProseStrong> the page's path, the site that
						linked to it, and the country, browser, operating system, device type,
						screen size and language it was viewed with. The query and fragment are cut
						from every address first, because on the{" "}
						<Link className={"underline"} to={"/run"}>
							runner
						</Link>{" "}
						the query is your command.
					</li>
					<li>
						<ProseStrong>A run in the runner:</ProseStrong> the command's name, whether
						it succeeded, failed or was interrupted, which <Code>--layout</Code> it
						asked for, and whether it included an input-file flag. The name is{" "}
						<Code>packall</Code>, <Code>npmb</Code> or <Code>pypib</Code>. Help, the
						version and a rejected command line are not runs, and are not counted.
					</li>
					<li>
						<ProseStrong>Why a run failed:</ProseStrong> one word from a fixed list,
						such as <Code>auth</Code>, <Code>not-found</Code> or{" "}
						<Code>unreachable</Code>, or <Code>unknown</Code> when the failure names no
						kind. The error message itself is never sent.
					</li>
					<li>
						<ProseStrong>A download from the runner:</ProseStrong> that one happened,
						and whether it was separate files or one ZIP.
					</li>
					<li>
						<ProseStrong>An answer to "Was this page helpful?":</ProseStrong> yes or no,
						and the path of the docs page it was asked on.
					</li>
				</ul>
				<p>Each one also says which deployment of the site it came from.</p>
			</ProseSection>

			<ProseSection title={"What is never sent"}>
				<p>
					Package names and versions, any other flag or its value, file names or contents,
					error messages, registry addresses, credentials, or anything else typed into the
					terminal. Files you attach to the runner never leave the tab.
				</p>
			</ProseSection>

			<ProseSection title={"How it is counted"}>
				<p>
					With <ExternalLink href={"https://umami.is"}>Umami Cloud</ExternalLink>. It sets
					no cookies and writes nothing to your browser's storage. If your browser sends
					Do Not Track, nothing is counted. Blocking the script breaks nothing on the
					site.
				</p>
			</ProseSection>

			<ProseSection title={"Installed commands"}>
				<p>
					The installed <Code>packall</Code>, <Code>npmb</Code> and <Code>pypib</Code>{" "}
					commands collect no telemetry. They make requests to package registries and the
					hosts that serve their package files.
				</p>
			</ProseSection>
		</ProsePage>
	);
}
