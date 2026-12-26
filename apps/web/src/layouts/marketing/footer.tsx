import { Link } from "@tanstack/react-router";

import { appConfig } from "@/configs/app";
import { Container } from "@/design/container";
import { Logo } from "@/design/logo";
import { newIssueUrl } from "@/lib/new-issue-url";
import { exactPath } from "@/lib/router";

export function Footer() {
	return (
		<footer className={"border-t border-terminal-line py-10"}>
			<Container>
				<div
					className={
						"flex flex-wrap items-center justify-between gap-4 text-sm text-terminal-dim"
					}
				>
					<Logo />
					<div className={"flex flex-wrap gap-6"}>
						<Link
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/docs/$"}
							activeOptions={exactPath}
							params={{ _splat: "" }}
						>
							Docs
						</Link>
						<Link
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/run"}
							activeOptions={exactPath}
						>
							Runner
						</Link>
						<Link
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/playground"}
							activeOptions={exactPath}
						>
							Playground
						</Link>
						<Link
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/about"}
							activeOptions={exactPath}
						>
							About
						</Link>
						<Link
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/contact"}
							activeOptions={exactPath}
						>
							Contact
						</Link>
						<Link
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/privacy"}
							activeOptions={exactPath}
						>
							Privacy
						</Link>
						<a
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							rel={"noreferrer"}
							target={"_blank"}
							href={`${appConfig.source.url}/blob/main/LICENSE`}
						>
							MIT licence
						</a>
						<a
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							href={"https://npmx.dev/package/@packall/cli"}
							rel={"noreferrer"}
							target={"_blank"}
						>
							npmx
						</a>
						<a
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							rel={"noreferrer"}
							target={"_blank"}
							href={appConfig.source.url}
						>
							GitHub
						</a>
						<a
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							rel={"noreferrer"}
							target={"_blank"}
							href={newIssueUrl()}
						>
							Feedback
						</a>
					</div>
				</div>
			</Container>
		</footer>
	);
}
