import { Link } from "@tanstack/react-router";
import { usePathname } from "fumadocs-core/framework";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { getLayoutTabs } from "fumadocs-ui/layouts/shared";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import { ArrowLeft } from "lucide-react";

import type { ComponentProps, PropsWithChildren } from "react";

import { appConfig } from "@/configs/app.config";
import { Logo } from "@/design/logo";
import { docsPackage } from "@/features/docs/versions";
import { Gitlab } from "@/ui/components/svgs/gitlab";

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
	const pathname = usePathname();
	const inPackage = docsPackage(pathname) !== undefined;
	// General pages offer every package as a tab; inside one, the sidebar's own
	// package and version dropdowns take over.
	const tabs = inPackage
		? undefined
		: getLayoutTabs(tree).flatMap((tab) =>
				tab.$folder?.root === "package" ? { url: tab.url, title: tab.title } : [],
			);

	return (
		<DocsLayout
			{...baseOptions()}
			tree={tree}
			tabs={tabs}
			tabMode={tabs ? "top" : "auto"}
			sidebar={{ banner: inPackage ? <GeneralDocsLink /> : undefined }}
		>
			{children}
		</DocsLayout>
	);
}

function GeneralDocsLink() {
	return (
		<Link
			className={
				"inline-flex items-center gap-2 text-sm text-fd-muted-foreground transition-colors hover:text-fd-accent-foreground"
			}
			params={{ _splat: "" }}
			to={"/docs/$"}
		>
			<ArrowLeft aria-hidden className={"size-4"} />
			General docs
		</Link>
	);
}
