/**
 * The frame every documentation page sits in.
 *
 * Fumadocs' own `DocsLayout` with this site's chrome poured into it. Separate
 * from the route because the route's job is the loader — which page, and the
 * tree it sits in — while this frame would look the same whatever that loader
 * returned.
 */
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

import type { ComponentProps, PropsWithChildren } from "react";

import { appConfig } from "@/configs/app.config";
import { Logo } from "@/design/logo";

/** Chrome shared by every Fumadocs layout. */
function baseOptions(): BaseLayoutProps {
	return {
		nav: {
			title: <Logo />,
		},
		// The two places to go from anywhere. `nested-url` on the docs so every
		// page under it keeps the link marked, `url` on the runner because there
		// is only the one page.
		links: [
			{ text: "Docs", url: "/docs", active: "nested-url" },
			{ text: "Run it", url: "/run", active: "url" },
		],
		githubUrl: appConfig.source.url,
	};
}

type Props = {
	tree: ComponentProps<typeof DocsLayout>["tree"];
};

export function DocsFrame(props: PropsWithChildren<Props>) {
	const { tree, children } = props;

	return (
		<DocsLayout {...baseOptions()} tree={tree}>
			{children}
		</DocsLayout>
	);
}
