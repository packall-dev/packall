import type { PropsWithChildren } from "react";

import { Footer } from "./footer";
import { IslandNav } from "./island-nav";

/** The frame around the landing page and the pages that read like it. */
export function MarketingLayout(props: PropsWithChildren) {
	const { children } = props;

	return (
		<>
			<IslandNav />
			{children}
			<Footer />
		</>
	);
}
