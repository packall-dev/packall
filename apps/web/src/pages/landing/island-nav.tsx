/**
 * The floating navigation island.
 *
 * A pill detached from the top of the page, which opens into a screen filling
 * overlay whose links arrive one after another. The hamburger does not swap for
 * a cross: the same two rules rotate and meet, because a control that morphs
 * says the thing it opened is still the thing it will close.
 *
 * Fumadocs' own search and theme controls are mounted inside it rather than
 * reimplemented. The search box runs against a static index and the theme
 * switch writes the class the whole palette hangs off; a second pair of those
 * would be two more things to keep in step with the docs pages.
 */

import { Link } from "@tanstack/react-router";
import { SearchTrigger } from "fumadocs-ui/layouts/shared/slots/search-trigger";
import { ThemeSwitch } from "fumadocs-ui/layouts/shared/slots/theme-switch";

import { useEffect, useState } from "react";

import { appConfig } from "@/configs/app.config";
import { Logo } from "@/design/logo";
import { cn } from "@/ui/lib/utils";

/** Staggered rather than computed, so the delays land on Tailwind's own steps. */
const destinations = [
	{ label: "Docs", splat: "", delay: "delay-100" },
	{ label: "Getting started", splat: "getting-started", delay: "delay-150" },
	{ label: "Every option", splat: "reference/cli", delay: "delay-200" },
] as const;

export function IslandNav() {
	const [isOpen, setIsOpen] = useState(false);

	useEffect(() => {
		if (!isOpen) return;

		function handleKeyDown(event: KeyboardEvent) {
			if (event.key === "Escape") setIsOpen(false);
		}

		// The overlay covers the document, so the document must not scroll
		// underneath it — otherwise closing it returns to a different place
		// than it was opened from.
		const { overflow } = document.body.style;

		document.body.style.overflow = "hidden";
		document.addEventListener("keydown", handleKeyDown);

		return () => {
			document.body.style.overflow = overflow;
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [isOpen]);

	function handleToggle() {
		setIsOpen((wasOpen) => !wasOpen);
	}

	return (
		<>
			{/*
			 * Ahead of the island in the tab order, and only visible once it
			 * has focus — the one control on the page whose whole job is to
			 * skip the rest of it.
			 */}
			<a
				className={
					"sr-only rounded-lg bg-terminal-accent px-3 py-2 text-base font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-6 focus:left-6 focus:z-60"
				}
				href={"#content"}
			>
				Skip to content
			</a>

			<header className={"fixed inset-x-0 top-0 z-50"}>
				<nav
					aria-label={"Main"}
					className={
						"mx-auto mt-6 flex w-max items-center gap-3 rounded-full border border-terminal-line bg-terminal-surface/70 px-3 py-2 backdrop-blur-xl transition-all duration-700 ease-fluid"
					}
				>
					{/*
					 * `activeProps` rather than a hard-coded `aria-current`,
					 * because this island is mounted on more than one route
					 * while the two landing compositions are being compared —
					 * and a navigation that claims to be on the current page
					 * from two different pages is worse than one that says
					 * nothing.
					 */}
					{/*
					 * `inline-flex` rather than the default inline box. An inline
					 * anchor wrapping the logo is laid out as a line of text, so
					 * it carries the font's leading and descender space under its
					 * contents — which sat the word `packall` two pixels above
					 * `Run it` beside it, even though the pill centres every box
					 * it holds. A flex box has no line box, so the padding is the
					 * whole of its height.
					 */}
					<Link
						activeOptions={{ exact: true }}
						activeProps={{ "aria-current": "page" }}
						className={
							"inline-flex items-center rounded-full px-3 py-2 text-sm font-semibold text-terminal-ink transition-all duration-700 ease-fluid hover:bg-terminal-raised active:translate-y-px"
						}
						to={"/"}
					>
						<Logo />
					</Link>

					{/*
					 * `font-mono`, matching the word beside it. Both labels sit in
					 * the same 20px line box and both are centred in it, but a
					 * mono face and the system sans put their baselines in
					 * different places inside that box — so `packall` read as
					 * sitting lower than `Run it` however the boxes were aligned.
					 * Two faces on one pill was the actual fault; the rest of the
					 * site's navigation is already mono.
					 */}
					<Link
						activeProps={{ "aria-current": "page" }}
						className={
							"inline-flex items-center rounded-full px-3 py-2 font-mono text-sm font-medium tracking-tight text-terminal-ink transition-all duration-700 ease-fluid hover:bg-terminal-raised active:translate-y-px"
						}
						to={"/run"}
					>
						Run it
					</Link>

					<SearchTrigger hideIfDisabled />
					<ThemeSwitch mode={"light-dark"} />

					<button
						aria-controls={"nav-overlay"}
						aria-expanded={isOpen}
						aria-label={isOpen ? "Close menu" : "Open menu"}
						className={
							"relative flex size-8 items-center justify-center rounded-full text-terminal-ink transition-all duration-700 ease-fluid hover:bg-terminal-raised focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none active:translate-y-px"
						}
						type={"button"}
						onClick={handleToggle}
					>
						<span
							className={cn(
								"absolute h-px w-4 bg-current transition-all duration-700 ease-fluid",
								isOpen ? "rotate-45" : "-translate-y-1",
							)}
						/>
						<span
							className={cn(
								"absolute h-px w-4 bg-current transition-all duration-700 ease-fluid",
								isOpen ? "-rotate-45" : "translate-y-1",
							)}
						/>
					</button>
				</nav>
			</header>

			{/*
			 * `invisible` as well as transparent, so the overlay is not a sheet
			 * of glass over every link on the page while it is closed. It is
			 * rendered rather than mounted on demand because a transition needs
			 * two states to move between.
			 */}
			<div
				className={cn(
					"fixed inset-0 z-40 bg-terminal-surface/80 backdrop-blur-3xl transition-all duration-700 ease-fluid",
					isOpen ? "visible opacity-100" : "invisible opacity-0",
				)}
				id={"nav-overlay"}
			>
				<div className={"flex h-full flex-col items-center justify-center gap-6"}>
					{destinations.map((destination) => (
						<Link
							key={destination.label}
							className={cn(
								"text-4xl font-semibold text-terminal-ink transition-all duration-700 ease-fluid hover:text-terminal-accent focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none md:text-5xl",
								destination.delay,
								isOpen ? "translate-y-0 opacity-100" : "translate-y-12 opacity-0",
							)}
							params={{ _splat: destination.splat }}
							tabIndex={isOpen ? 0 : -1}
							to={"/docs/$"}
						>
							{destination.label}
						</Link>
					))}

					<a
						className={cn(
							"text-4xl font-semibold text-terminal-ink transition-all delay-300 duration-700 ease-fluid hover:text-terminal-accent focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none md:text-5xl",
							isOpen ? "translate-y-0 opacity-100" : "translate-y-12 opacity-0",
						)}
						href={appConfig.source.url}
						rel={"noreferrer"}
						tabIndex={isOpen ? 0 : -1}
						target={"_blank"}
						onClick={handleToggle}
					>
						GitLab
					</a>
				</div>
			</div>
		</>
	);
}
