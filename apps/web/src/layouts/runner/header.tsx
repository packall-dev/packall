import { Link } from "@tanstack/react-router";
import { SearchTrigger } from "fumadocs-ui/layouts/shared/slots/search-trigger";
import { ThemeSwitch } from "fumadocs-ui/layouts/shared/slots/theme-switch";
import { MessageSquareText } from "lucide-react";

import { appConfig } from "@/configs/app.config";
import { Logo } from "@/design/logo";
import { newIssueUrl } from "@/lib/new-issue-url";
import { Gitlab } from "@/ui/components/svgs/gitlab";

export function Header() {
	return (
		<header
			className={
				"relative z-30 flex h-(--runner-header-height) shrink-0 items-center gap-4 border-b border-terminal-line bg-background px-4 lg:px-6 @max-[28.25rem]:gap-2 @max-[28.25rem]:px-3"
			}
		>
			{/*
			 * `inline-flex` rather than the default inline box, and it is an
			 * alignment fix rather than a preference. An inline anchor wrapping
			 * the logo is laid out as a line of text, so it carries the font's
			 * leading and descender space under its contents — which made the
			 * word `packall` sit two pixels above `DOCS` and `RUNNER` beside it,
			 * even though every box in the row was centred. A flex box has no
			 * line box, so the padding is the whole of its height.
			 *
			 * Under 452px the header cannot hold every control, and the frame
			 * clips what overflows, so the logo keeps only its mark (the name
			 * stays for screen readers) and the link to this page is dropped.
			 */}
			<Link
				className={
					"inline-flex items-center rounded-lg px-2 py-1 text-sm font-semibold text-terminal-ink transition-all duration-700 ease-fluid hover:bg-terminal-raised active:translate-y-px @max-[28.25rem]:[&>span>span]:sr-only"
				}
				to={"/"}
			>
				<Logo />
			</Link>

			<nav aria-label={"Site"} className={"flex items-center gap-4 @max-[28.25rem]:gap-2"}>
				<Link className={navClass(false)} params={{ _splat: "" }} to={"/docs/$"}>
					Docs
				</Link>
				{/*
				 * Marked current from here rather than by `activeProps`: this
				 * header only renders under `/run`, so the answer is known, and
				 * `activeProps` on a parent route would also light up while a
				 * child is showing — which is right, but says it twice.
				 */}
				<Link
					search
					aria-current={"page"}
					className={`${navClass(true)} @max-[28.25rem]:hidden`}
					to={"/run"}
				>
					Runner
				</Link>
			</nav>

			<div className={"ml-auto flex items-center gap-1"}>
				<SearchTrigger hideIfDisabled />
				{/*
				 * The command stays out of the issue: a registry host is withheld
				 * from shared links, and an issue is public.
				 */}
				<a
					aria-label={"Report a problem with the runner"}
					className={
						"rounded-lg p-2 transition-all duration-700 ease-fluid hover:bg-terminal-raised focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none"
					}
					href={newIssueUrl({ template: "bug", title: "Runner: " })}
					rel={"noreferrer"}
					target={"_blank"}
					title={"Report a problem with the runner"}
				>
					<MessageSquareText aria-hidden className={"size-4"} />
				</a>
				<a
					aria-label={"packall on GitLab"}
					className={
						"rounded-lg p-2 transition-all duration-700 ease-fluid hover:bg-terminal-raised focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none"
					}
					href={appConfig.source.url}
					rel={"noreferrer"}
					target={"_blank"}
					title={"packall on GitLab"}
				>
					<Gitlab aria-hidden className={"size-4"} />
				</a>
				<a
					aria-label={"View @packall/cli on npmx"}
					className={
						"rounded-lg p-2 transition-all duration-700 ease-fluid hover:bg-terminal-raised focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none"
					}
					href={"https://npmx.dev/package/@packall/cli"}
					rel={"noreferrer"}
					target={"_blank"}
					title={"View @packall/cli on npmx"}
				>
					<svg aria-hidden className={"size-4"} viewBox={"0 0 153 153"}>
						<g transform={"translate(16.704 9.9827)"}>
							<path
								d={"m0.93476 97.205h24.081v23.693h-24.081z"}
								fill={"currentColor"}
							/>
							<path
								d={
									"m103.12-9.2307-3.6211 10.246-46.309 131-3.6211 10.246h15.537l3.6211-10.246 11.717-33.148 38.211-108.1z"
								}
								fill={"#51C8FC"}
							/>
						</g>
					</svg>
				</a>
				<ThemeSwitch mode={"light-dark"} />
			</div>
		</header>
	);
}

const navClass = (isCurrent: boolean): string =>
	`font-mono text-xs tracking-widest uppercase transition-colors duration-700 ease-fluid ${
		isCurrent ? "text-terminal-accent" : "text-terminal-dim hover:text-terminal-ink"
	}`;
