import { Link } from "@tanstack/react-router";
import { usePathname } from "fumadocs-core/framework";
import type { Folder, Item, Node, Root } from "fumadocs-core/page-tree";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { BaseLayoutProps, GetLayoutTabsOptions } from "fumadocs-ui/layouts/shared";
import { ArrowLeft } from "lucide-react";

import type { ComponentProps, PropsWithChildren } from "react";

import { appConfig } from "@/configs/app.config";
import { Logo } from "@/design/logo";
import {
	compareVersions,
	defaultEdition,
	docsScope,
	packageDefaultsFromTree,
	packageSlugFromFolder,
	versionFromFolder,
} from "@/features/docs/versions";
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
	const packageSlugs = new Set(Object.keys(defaults));
	const scope = docsScope(pageUrl ?? pathname, packageSlugs);

	if (scope.kind === "package-root") {
		return (
			<DocsLayout
				{...baseOptions()}
				sidebar={{ banner: <GeneralDocsLink /> }}
				tabs={packageTabOptions(defaults)}
				tree={packageRootTree(tree)}
			>
				{children}
			</DocsLayout>
		);
	}

	if (scope.kind === "package-version") {
		return (
			<DocsLayout
				{...baseOptions()}
				sidebar={{ banner: <GeneralDocsLink /> }}
				tabs={packageTabOptions(defaults)}
				tree={packageVersionTree(tree)}
			>
				{children}
			</DocsLayout>
		);
	}

	return (
		<DocsLayout {...baseOptions()} tabs={false} tree={generalTree(tree)}>
			{children}
		</DocsLayout>
	);
}

// Fumadocs caches the tree it was first given under the root's `$id`, so general,
// package-root, and package-version views need distinct root `$id`s to swap
// sidebars cleanly across client transitions.
const PACKAGE_VERSION_TREE_ID = "package-version";
const PACKAGE_ROOT_TREE_ID = "package-root";
const GENERAL_TREE_ID = "general";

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

/** The full tree, as versioned package pages show it. */
export function packageVersionTree(tree: Root): Root {
	return { ...tree, $id: PACKAGE_VERSION_TREE_ID };
}

function editionUrl(folder: Folder): string | undefined {
	if (folder.root !== "version") return undefined;
	return (
		folder.index?.url ??
		folder.children.find((child): child is Item => child.type === "page")?.url
	);
}

function versionPageLinks(nodes: readonly Node[], prefix: string): Array<Item> {
	const entries: Array<{ version: string; node: Folder; url: string }> = [];
	for (const node of nodes) {
		if (node.type !== "folder") continue;
		if (node.root === "version") {
			const url = editionUrl(node);
			const version = versionFromFolder(node);
			if (url && version) entries.push({ version, node, url });
			continue;
		}
		for (const nested of collectNestedVersionEntries(node.children)) {
			entries.push(nested);
		}
	}
	entries.sort((a, b) => compareVersions(a.version, b.version));
	return entries.map(({ node, url }) => ({
		type: "page",
		$id: `${prefix}:${node.$id}`,
		name: node.name,
		url,
	}));
}

function collectNestedVersionEntries(
	nodes: readonly Node[],
): Array<{ version: string; node: Folder; url: string }> {
	const entries: Array<{ version: string; node: Folder; url: string }> = [];
	for (const node of nodes) {
		if (node.type !== "folder") continue;
		if (node.root === "version") {
			const url = editionUrl(node);
			const version = versionFromFolder(node);
			if (url && version) entries.push({ version, node, url });
			continue;
		}
		entries.push(...collectNestedVersionEntries(node.children));
	}
	return entries;
}

function flattenPackageChildren(node: Folder, prefix: string): Array<Node> {
	const versionNodes: Array<Node> = [];
	const otherNodes: Array<Node> = [];
	for (const child of node.children) {
		if (child.type === "folder") {
			const links = versionPageLinks([child], prefix);
			if (links.length > 0 && child.root !== "version") {
				versionNodes.push({
					type: "folder",
					$id: `${prefix}:${child.$id}`,
					name: child.name,
					defaultOpen: true,
					children: links,
				});
			} else if (links.length > 0) {
				versionNodes.push(...links);
			} else {
				otherNodes.push({ ...child, $id: `${prefix}:${child.$id}` });
			}
			continue;
		}
		otherNodes.push({ ...child, $id: `${prefix}:${child.$id}` });
	}
	return [...versionNodes, ...otherNodes];
}

/**
 * The tree unversioned package pages (such as a package changelog) show: keeps
 * package roots so the package dropdown stays visible, and flattens `versions/`
 * subfolders into direct links so version subtrees stay collapsed.
 */
export function packageRootTree(tree: Root): Root {
	return {
		...tree,
		$id: PACKAGE_ROOT_TREE_ID,
		children: tree.children.map((node) => {
			if (node.type !== "folder" || node.root !== "package") return node;
			return {
				...node,
				$id: `${PACKAGE_ROOT_TREE_ID}:${node.$id}`,
				children: flattenPackageChildren(node, PACKAGE_ROOT_TREE_ID),
			};
		}),
	};
}

/**
 * The tree general pages show. Each package becomes an expandable folder whose
 * heading opens its default edition and lists a `Versions` group separately
 * from shared unversioned package pages such as its changelog.
 */
export function generalTree(tree: Root): Root {
	return {
		...tree,
		$id: GENERAL_TREE_ID,
		children: tree.children.map((node) => {
			if (node.type !== "folder" || node.root !== "package") return node;
			const versionEntries = collectNestedVersionEntries(node.children).toSorted((a, b) =>
				compareVersions(a.version, b.version),
			);
			const defaultVer = defaultEdition(versionEntries.map((entry) => entry.version));
			const defaultUrl =
				versionEntries.find((entry) => entry.version === defaultVer)?.url ??
				versionEntries[0]?.url;
			const { root: _root, ...rest } = node;
			return {
				...rest,
				$id: `${GENERAL_TREE_ID}:${node.$id}`,
				...(defaultUrl
					? {
							index: {
								type: "page",
								$id: `${GENERAL_TREE_ID}:${node.$id}:index`,
								name: node.name,
								url: defaultUrl,
							},
						}
					: {}),
				children: flattenPackageChildren(node, GENERAL_TREE_ID),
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
