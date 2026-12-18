import { Link } from "@tanstack/react-router";
import { usePathname } from "fumadocs-core/framework";
import type { Folder, Item, Node, Root } from "fumadocs-core/page-tree";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { BaseLayoutProps, GetLayoutTabsOptions } from "fumadocs-ui/layouts/shared";
import { ArrowLeft } from "lucide-react";

import type { ComponentProps, PropsWithChildren } from "react";

import { appConfig } from "@/configs/app.config";
import { Logo } from "@/design/logo";
import { EditionBanner } from "@/features/docs/edition-banner";
import {
	docsScope,
	editionNotice,
	packageDefaultsFromTree,
	packageSlugFromFolder,
} from "@/features/docs/versions";
import { PreviewBanner } from "@/features/notices";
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
	pageUrl?: string;
};

export function DocsFrame(props: PropsWithChildren<Props>) {
	const { tree, pageUrl, children } = props;
	const pathname = usePathname();
	const defaults = packageDefaultsFromTree(tree);
	const scope = docsScope(pageUrl ?? pathname, new Set(Object.keys(defaults)));
	const inPackage = scope.kind !== "general";
	const notice = editionNotice(pageUrl ?? pathname, tree, defaults);

	return (
		<>
			<PreviewBanner />
			{notice && <EditionBanner notice={notice} />}
			<DocsLayout
				{...baseOptions()}
				sidebar={inPackage ? { banner: <GeneralDocsLink /> } : undefined}
				tabs={packageTabOptions(defaults)}
				tree={
					scope.kind === "package-version" ? tree : collapsedVersionsTree(tree, defaults)
				}
			>
				{children}
			</DocsLayout>
		</>
	);
}

// Fumadocs caches the tree it was first given under the root's `$id`, so the
// overview/changelog view uses a distinct `$id` from the canonical versioned tree.
const OVERVIEW_TREE_ID = "docs-overview";

export function packageTabOptions(
	defaults: Readonly<Record<string, string>>,
): GetLayoutTabsOptions {
	return {
		transform(option, node) {
			if (node.root !== "package") return option;
			const pkg = packageSlugFromFolder(node);
			const version = pkg ? defaults[pkg] : undefined;
			if (!pkg || !version) return option;
			return { ...option, url: `/docs/${pkg}/versions/${version}` };
		},
	};
}

function versionLink(folder: Folder): Item | undefined {
	const url =
		folder.index?.url ??
		folder.children.find((child): child is Item => child.type === "page")?.url;
	if (!url) return undefined;
	return {
		type: "page",
		$id: `overview:${folder.$id}`,
		name: folder.name,
		url,
	};
}

function packageIndex(folder: Folder, url: string): Item {
	return {
		type: "page",
		$id: `overview:${folder.$id}:index`,
		name: folder.name,
		url,
	};
}

function collapseVersions(nodes: readonly Node[]): Array<Node> {
	const collapsed: Array<Node> = [];
	for (const node of nodes) {
		if (node.type === "folder" && node.root === "version") {
			const link = versionLink(node);
			if (link) collapsed.push(link);
			continue;
		}
		if (node.type === "folder") {
			collapsed.push({
				...node,
				$id: `overview:${node.$id}`,
				children: collapseVersions(node.children),
			});
			continue;
		}
		collapsed.push({ ...node, $id: `overview:${node.$id}` });
	}
	return collapsed;
}

/** Collapses `root: "version"` subtrees into direct links and makes package headings clickable. */
export function collapsedVersionsTree(
	tree: Root,
	defaults: Readonly<Record<string, string>>,
): Root {
	return {
		...tree,
		$id: OVERVIEW_TREE_ID,
		children: tree.children.map((node) => {
			if (node.type !== "folder" || node.root !== "package") return node;
			const pkg = packageSlugFromFolder(node);
			const defaultVer = pkg ? defaults[pkg] : undefined;
			return {
				...node,
				$id: `overview:${node.$id}`,
				...(pkg && defaultVer
					? { index: packageIndex(node, `/docs/${pkg}/versions/${defaultVer}`) }
					: {}),
				children: collapseVersions(node.children),
			};
		}),
	};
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
