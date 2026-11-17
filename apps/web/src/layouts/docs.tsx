import { useRouterState } from "@tanstack/react-router";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";

import type { ComponentProps, PropsWithChildren } from "react";

import { appConfig } from "@/configs/app.config";
import { Logo } from "@/design/logo";
import { editionLink } from "@/features/docs/versions";
import { Gitlab } from "@/ui/components/svgs/gitlab";

/** Chrome shared by every Fumadocs layout. */
function baseOptions(path: string): BaseLayoutProps {
	return {
		nav: {
			title: <Logo />,
		},
		// The two places to go from anywhere. `nested-url` on the docs so every
		// page under it keeps the link marked, `url` on the runner because there
		// is only the one page.
		links: [
			{ text: "Docs", url: editionLink("/docs", path), active: "nested-url" },
			{ text: "Run it", url: "/run", active: "url" },
			// Not `githubUrl`, which Fumadocs always draws as the GitHub logo.
			{
				type: "icon",
				icon: <Gitlab aria-hidden />,
				text: "GitLab",
				label: "packall on GitLab",
				url: appConfig.source.url,
				external: true,
			},
		],
	};
}

type Props = {
	tree: ComponentProps<typeof DocsLayout>["tree"];
};

export function DocsFrame(props: PropsWithChildren<Props>) {
	const { tree, children } = props;
	const path = useRouterState({ select: (state) => state.location.pathname });

	return (
		<DocsLayout {...baseOptions(path)} tree={tree}>
			{children}
		</DocsLayout>
	);
}
