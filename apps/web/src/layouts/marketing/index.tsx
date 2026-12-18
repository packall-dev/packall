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
			 * First in the tab order, ahead of a preview banner's links and the
			 * island, and only visible once it has focus — the one control on
			 * the page whose whole job is to skip the rest of it.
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
			 * One announcement in two shapes. A card in the left gutter where
			 * the gutter is wide enough to hold it beside the 64rem column,
			 * and a row in the page under the island otherwise, which scrolls
			 * away with the page. The row clears the island the way every page
			 * does, and its negative margin hands most of the page's own
			 * clearance back.
			 */}
			<AnnouncementNotice
				className={"fixed top-28 left-6 z-30 hidden w-60 min-[1600px]:flex"}
				variant={"card"}
			/>
			<div
				className={
					"mx-auto -mb-16 w-full max-w-5xl px-6 pt-24 empty:hidden min-[1600px]:hidden"
				}
			>
				<AnnouncementNotice variant={"row"} />
			</div>
			{children}
			<Footer />
		</>
	);
}
