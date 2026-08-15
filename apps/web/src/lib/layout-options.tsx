/** Chrome shared by every Fumadocs layout. */
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

export function baseOptions(): BaseLayoutProps {
	return {
		nav: {
			title: "packall",
		},
		// The two places to go from anywhere. `nested-url` on the docs so every
		// page under it keeps the link marked, `url` on the runner because there
		// is only the one page.
		links: [
			{ text: "Docs", url: "/docs", active: "nested-url" },
			{ text: "Run it", url: "/run", active: "url" },
		],
		githubUrl: "https://github.com/levyyeh/packall",
	};
}
