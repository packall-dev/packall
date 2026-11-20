import { Link } from "@tanstack/react-router";
import { usePathname } from "fumadocs-core/framework";
import type { Folder, Root } from "fumadocs-core/page-tree";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { getLayoutTabs } from "fumadocs-ui/layouts/shared";
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import { ArrowLeft } from "lucide-react";

import type { ComponentProps, PropsWithChildren } from "react";

import { appConfig } from "@/configs/app.config";
import { Logo } from "@/design/logo";
import { docsPackage, stableDocsPath } from "@/features/docs/versions";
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

	// Inside a package, the sidebar's own package and version dropdowns take over.
	if (inPackage)
		return (
			<DocsLayout
				{...baseOptions()}
				tree={packageTree(tree)}
				sidebar={{ banner: <GeneralDocsLink /> }}
			>
				{children}
			</DocsLayout>
		);

	return (
		<DocsLayout
			{...baseOptions()}
			tree={generalTree(tree)}
			tabs={packageTabs(tree).map((tab) => ({ url: tab.url, title: tab.title }))}
			tabMode={"top"}
		>
			{children}
		</DocsLayout>
	);
}

// Fumadocs caches the tree it was first given under the root's `$id`, so the
// package and general trees need different ones: sharing it keeps the general
// sidebar, without the API pages or the version dropdown, after navigating
// into a package.
const PACKAGE_TREE_ID = "packages";
const GENERAL_TREE_ID = "general";

function packageTabs(tree: Root) {
	return getLayoutTabs(tree).filter((tab) => tab.$folder?.root === "package");
}

/** The full tree, as package pages show it. */
export function packageTree(tree: Root): Root {
	return { ...tree, $id: PACKAGE_TREE_ID };
}

/**
 * The tree general pages show. A package's name opens its default edition and
 * expands to one link per version. Left as is, it would list its own landing
 * page under its name and nest every page of every version below that.
 */
export function generalTree(tree: Root): Root {
	const packages = packageTabs(tree);
	return {
		...tree,
		$id: GENERAL_TREE_ID,
		children: tree.children.map((node) => {
			const tab = packages.find((candidate) => candidate.$folder === node);
			if (!tab || node.type !== "folder") return node;
			return {
				type: "folder",
				$id: `${GENERAL_TREE_ID}:${node.$id}`,
				name: node.name,
				root: node.root,
				index: { type: "page", name: node.name, url: stableDocsPath(tab.url) },
				children: node.children.flatMap((version) => {
					const url = version.type === "folder" ? editionUrl(version) : undefined;
					return url
						? {
								type: "page",
								$id: `${GENERAL_TREE_ID}:${version.$id}`,
								name: version.name,
								url,
							}
						: [];
				}),
			};
		}),
	};
}

/** A version folder's landing page: its index, or the first page it lists. */
function editionUrl(folder: Folder): string | undefined {
	if (folder.root !== "version") return undefined;
	return folder.index?.url ?? folder.children.find((child) => child.type === "page")?.url;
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
