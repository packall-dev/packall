import type { PropsWithChildren } from "react";

import { AnnouncementNotice, PreviewBanner } from "@/features/notices";
import { Footer } from "./footer";
import { IslandNav } from "./island-nav";

/** The frame around the landing page and the pages that read like it. */
export function MarketingLayout(props: PropsWithChildren) {
	const { children } = props;

	return (
		<>
			{/*
			 * First in the tab order, ahead of the preview banner's links and the
			 * island, and visible only on focus.
			 */}
			<a
				className={
					"sr-only rounded-lg bg-terminal-accent px-3 py-2 text-base font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-6 focus:left-6 focus:z-60"
				}
				href={"#content"}
			>
				Skip to content
			</a>
			<PreviewBanner />
			<IslandNav />
			{/*
			 * A card in the left gutter from 1600px, where it fits beside the
			 * 64rem column, and a row under the island below that. The row's
			 * top padding clears the island, and its negative bottom margin
			 * gives back most of the page's own clearance. That margin lays the
			 * page's padding over the row, so `relative z-10` keeps the row's
			 * link and close button clickable.
			 */}
			<AnnouncementNotice
				className={"fixed bottom-6 left-6 z-30 hidden w-60 min-[1600px]:flex"}
				variant={"card"}
			/>
			<div
				className={
					"relative z-10 mx-auto -mb-16 w-full max-w-5xl px-6 pt-24 empty:hidden min-[1600px]:hidden md:-mb-24"
				}
			>
				<AnnouncementNotice variant={"row"} />
			</div>
			{children}
			<Footer />
		</>
	);
}
