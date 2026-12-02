import { createFileRoute, Link } from "@tanstack/react-router";

import { appConfig } from "@/configs/app.config";
import { Code } from "@/design/code";
import { ExternalLink, ProsePage, ProseSection, ProseStrong } from "@/design/prose";
import { LINK_PREVIEWS_PATH, seo } from "@/lib/seo";

export const Route = createFileRoute("/_marketing/about")({
	component: AboutRoute,
	head: ({ match }) =>
		seo({
			title: `About | ${appConfig.name}`,
			description: `What ${appConfig.name} is, what it is made of, and how it is maintained and released.`,
			path: match.pathname,
			image: `${LINK_PREVIEWS_PATH}/home.png`,
			imageAlt: `${appConfig.name}: Carry npm packages across an air gap`,
		}),
});

function AboutRoute() {
	return (
		<ProsePage
			title={"About packall"}
			lead={
				"packall bundles npm packages and everything they depend on into tarballs, so a network that cannot reach the public registry can still install them."
			}
		>
			<ProseSection title={"What it does"}>
				<p>
					You name the packages, or point it at a <Code>package.json</Code>, a lockfile or
					a list of approved specs. packall resolves each one and its complete dependency
					closure, downloads every tarball once, and checks each against the checksum the
					registry advertised. A package whose registry advertised no usable checksum is
					still bundled, and the run reports it as unverified. It writes bundles laid out
					the way a registry serves them, so they import into Artifactory, Nexus or
					Verdaccio without path rewriting.
				</p>
				<p>
					Each bundle carries <Code>bundle-manifest.json</Code>, which records every
					package's version, integrity string, source URL and the reason it is included,
					for whoever reviews what crosses the boundary.
				</p>
			</ProseSection>

			<ProseSection title={"What it is made of"}>
				<ul className={"list-disc space-y-2 pl-5"}>
					<li>
						<ProseStrong>
							<Code>@packall/cli</Code>
						</ProseStrong>{" "}
						is the <Code>packall</Code> command.
					</li>
					<li>
						<ProseStrong>
							<Code>@packall/core</Code>
						</ProseStrong>{" "}
						is the engine: resolution, download, verification and packaging. It knows
						nothing about npm.
					</li>
					<li>
						<ProseStrong>
							<Code>@packall/npm</Code>
						</ProseStrong>{" "}
						is npm for packall: the npm-protocol backend, which reads{" "}
						<Code>.npmrc</Code> the way npm does, npm's rules, and the <Code>npmb</Code>{" "}
						command. It was published as <Code>@packall/registry-npm</Code> up to 0.6.1.
					</li>
					<li>
						<ProseStrong>
							<Code>@packall/pypi</Code>
						</ProseStrong>{" "}
						is PyPI for packall: the Simple API backend, PyPI's rules, and the{" "}
						<Code>pypib</Code> command.
					</li>
					<li>
						<ProseStrong>
							<Code>@packall/cli-core</Code>
						</ProseStrong>{" "}
						is what every command shares: the command factory, flags, prompts, progress
						and summaries.
					</li>
					<li>
						<ProseStrong>This site</ProseStrong> holds the{" "}
						<Link className={"underline"} params={{ _splat: "" }} to={"/docs/$"}>
							documentation
						</Link>{" "}
						and the{" "}
						<Link className={"underline"} to={"/run"}>
							browser runner
						</Link>
						, which runs the same <Code>@packall/cli</Code> in a tab.
					</li>
				</ul>
			</ProseSection>

			<ProseSection title={"How it is maintained"}>
				<p>
					packall is open source under the{" "}
					<ExternalLink href={`${appConfig.source.url}/-/blob/main/LICENSE`}>
						MIT licence
					</ExternalLink>{" "}
					and developed in the open in the{" "}
					<ExternalLink href={appConfig.source.group}>
						packall group on GitLab
					</ExternalLink>
					. Every change lands through a merge request whose pipeline type-checks, lints
					and tests the workspace, and installs the packed packages into a clean project.
				</p>
				<p>
					Releases go to <ExternalLink href={appConfig.npm.url}>npm</ExternalLink> from
					CI, with provenance. Each package keeps a changelog of every change a user would
					notice (
					<Link
						className={"underline"}
						params={{ _splat: "cli/changelog" }}
						to={"/docs/$"}
					>
						CLI
					</Link>
					,{" "}
					<Link
						className={"underline"}
						params={{ _splat: "core/changelog" }}
						to={"/docs/$"}
					>
						core
					</Link>
					,{" "}
					<Link
						className={"underline"}
						params={{ _splat: "npm/changelog" }}
						to={"/docs/$"}
					>
						npm
					</Link>
					,{" "}
					<Link
						className={"underline"}
						params={{ _splat: "pypi/changelog" }}
						to={"/docs/$"}
					>
						PyPI
					</Link>
					,{" "}
					<Link
						className={"underline"}
						params={{ _splat: "cli-core/changelog" }}
						to={"/docs/$"}
					>
						cli-core
					</Link>
					), and the documentation keeps an edition for each package's releases beside the
					one in progress.
				</p>
				<p>
					Security fixes go into the latest published <Code>0.x</Code> release. The{" "}
					<ExternalLink href={`${appConfig.source.url}/-/blob/main/SECURITY.md`}>
						security policy
					</ExternalLink>{" "}
					says how to report a vulnerability.
				</p>
			</ProseSection>

			<ProseSection title={"Getting in touch"}>
				<p>
					Questions, bugs and suggestions go to the issue tracker.{" "}
					<Link className={"underline"} to={"/contact"}>
						Contact
					</Link>{" "}
					lists every channel, and{" "}
					<Link className={"underline"} to={"/privacy"}>
						Privacy
					</Link>{" "}
					says what this site counts.
				</p>
			</ProseSection>
		</ProsePage>
	);
}
