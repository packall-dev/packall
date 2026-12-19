import { Link } from "@tanstack/react-router";

import { appConfig } from "@/configs/app.config";
import { Container } from "@/design/container";
import { Logo } from "@/design/logo";
import { newIssueUrl } from "@/lib/new-issue-url";
import { exactPath } from "@/lib/router/active-options";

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
							activeOptions={exactPath}
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							params={{ _splat: "" }}
							to={"/docs/$"}
						>
							Docs
						</Link>
						<Link
							activeOptions={exactPath}
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/run"}
						>
							Runner
						</Link>
						<Link
							activeOptions={exactPath}
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/about"}
						>
							About
						</Link>
						<Link
							activeOptions={exactPath}
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/contact"}
						>
							Contact
						</Link>
						<Link
							activeOptions={exactPath}
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/privacy"}
						>
							Privacy
						</Link>
						<a
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							href={`${appConfig.source.url}/blob/main/LICENSE`}
							rel={"noreferrer"}
							target={"_blank"}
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
							href={appConfig.source.url}
							rel={"noreferrer"}
							target={"_blank"}
						>
							GitHub
						</a>
						<a
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							href={newIssueUrl()}
							rel={"noreferrer"}
							target={"_blank"}
						>
							Feedback
						</a>
					</div>
				</div>
			</Container>
		</footer>
	);
}
