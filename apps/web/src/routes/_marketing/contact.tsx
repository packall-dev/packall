import { createFileRoute, Link } from "@tanstack/react-router";

import { appConfig } from "@/configs/app.config";
import { ExternalLink, ProsePage, ProseSection, ProseStrong } from "@/design/prose";
import { newIssueUrl } from "@/lib/new-issue-url";
import { LINK_PREVIEWS_PATH, seo } from "@/lib/seo";

export const Route = createFileRoute("/_marketing/contact")({
	component: ContactRoute,
	head: ({ match }) =>
		seo({
			title: `Contact | ${appConfig.name}`,
			description: `Where to report a bug, ask a question, suggest a change or report a vulnerability in ${appConfig.name}.`,
			path: match.pathname,
			image: `${LINK_PREVIEWS_PATH}/home.png`,
			imageAlt: `${appConfig.name}: Carry npm packages across an air gap`,
		}),
});

function ContactRoute() {
	return (
		<ProsePage
			title={"Contact"}
			lead={
				"packall is supported through its GitLab issue tracker. Anyone can read the issues; opening one needs a GitLab account."
			}
		>
			<ProseSection title={"Bugs, questions and suggestions"}>
				<ul className={"list-disc space-y-2 pl-5"}>
					<li>
						<ProseStrong>Something broke:</ProseStrong>{" "}
						<ExternalLink href={newIssueUrl({ template: "bug" })}>
							open a bug report
						</ExternalLink>{" "}
						with the command you ran and its output. The{" "}
						<Link
							className={"underline"}
							params={{ _splat: "troubleshooting" }}
							to={"/docs/$"}
						>
							troubleshooting page
						</Link>{" "}
						explains the common errors first.
					</li>
					<li>
						<ProseStrong>Something is missing:</ProseStrong>{" "}
						<ExternalLink href={newIssueUrl({ template: "feature" })}>
							suggest a feature
						</ExternalLink>
						.
					</li>
					<li>
						<ProseStrong>The docs are wrong or unclear:</ProseStrong> use{" "}
						<em>Feedback</em> on the page itself, or{" "}
						<ExternalLink href={newIssueUrl({ template: "docs" })}>
							open a docs issue
						</ExternalLink>
						.
					</li>
					<li>
						<ProseStrong>Anything else:</ProseStrong> search the{" "}
						<ExternalLink href={`${appConfig.source.url}/-/issues`}>
							existing issues
						</ExternalLink>
						, then open one.
					</li>
				</ul>
			</ProseSection>

			<ProseSection title={"Security"}>
				<p>
					Report a vulnerability in a{" "}
					<ExternalLink href={newIssueUrl({ confidential: true })}>
						confidential issue
					</ExternalLink>
					, which is visible only to people with sufficient project permissions. Check
					that <ProseStrong>This issue is confidential</ProseStrong> is ticked before you
					submit, and never report one in a public issue or merge request. The{" "}
					<ExternalLink href={`${appConfig.source.url}/-/blob/main/SECURITY.md`}>
						security policy
					</ExternalLink>{" "}
					lists what to include and which releases receive fixes.
				</p>
			</ProseSection>

			<ProseSection title={"Code and packages"}>
				<ul className={"list-disc space-y-2 pl-5"}>
					<li>
						<ProseStrong>Source:</ProseStrong>{" "}
						<ExternalLink href={appConfig.source.url}>
							gitlab.com/yl-packall/packall
						</ExternalLink>
						. Merge requests are welcome; the contributing guide in the repository
						covers setup and the checks.
					</li>
					<li>
						<ProseStrong>Package:</ProseStrong>{" "}
						<ExternalLink href={appConfig.npm.url}>@packall/cli on npm</ExternalLink>.
					</li>
					<li>
						<ProseStrong>About the project:</ProseStrong>{" "}
						<Link className={"underline"} to={"/about"}>
							what packall is and how it is maintained
						</Link>
						.
					</li>
				</ul>
			</ProseSection>
		</ProsePage>
	);
}
