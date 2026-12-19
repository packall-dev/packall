import type { PropsWithChildren } from "react";

import { SkipLink } from "@/design/skip-link";
import { AnnouncementNotice, PreviewBanner } from "@/features/notices";
import { Footer } from "./footer";
import { IslandNav } from "./island-nav";

/** The frame around the landing page and the pages that read like it. */
export function MarketingLayout(props: PropsWithChildren) {
	const { children } = props;

	return (
		<>
			<SkipLink href={"#content"} />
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
