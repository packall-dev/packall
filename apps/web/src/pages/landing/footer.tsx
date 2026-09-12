/**
 * The page's foot.
 *
 * The design system asks for privacy and terms links. This site collects
 * nothing and has neither page, and a link to a page that does not exist is the
 * dead link the same system forbids — so the licence stands in for both, which
 * is the document that actually governs using this.
 */

import { Link } from "@tanstack/react-router";

import { appConfig } from "@/configs/app.config";
import { Logo } from "@/design/logo";
import { Container } from "./container";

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
							params={{ _splat: "" }}
							to={"/docs/$"}
						>
							Docs
						</Link>
						<Link
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							to={"/run"}
						>
							Runner
						</Link>
						<a
							className={
								"transition-colors duration-700 ease-fluid hover:text-terminal-ink"
							}
							href={`${appConfig.source.url}/-/blob/main/LICENSE`}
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
							GitLab
						</a>
					</div>
				</div>
			</Container>
		</footer>
	);
}
