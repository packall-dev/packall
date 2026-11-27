import type { Folder, Item, Node, Root } from "fumadocs-core/page-tree";
import { llms } from "fumadocs-core/source";
import type { LoaderConfig, LoaderOutput } from "fumadocs-core/source";

import { absoluteUrl } from "@/lib/seo";
import { docsScope, packageDefaultsFromTree } from "./versions";

/** An edition's overview: its index page, or its first page when it has no index. */
function overview(node: Node | Root): Item | undefined {
	if (node.type !== "folder" || node.root !== "version") return undefined;
	return node.index ?? node.children.find((child): child is Item => child.type === "page");
}

/**
 * The files `docs` offers agents: `/llms.txt`, each page's `.md`, and for each package edition an
 * `llms.txt` of its pages and an `llms-full.txt` holding all of them. The site's `llms.txt` lists
 * each edition as one link, so it stays short however many editions there are.
 */
export function docsLlmsOf<C extends LoaderConfig>(
	docs: LoaderOutput<C>,
	renderPage: (page: C["page"]) => Promise<string>,
) {
	/** `@packall/cli 0.6.1 (latest)` for a version folder, or `undefined` for any other node. */
	const editionName = (node: Node | Root): string | undefined => {
		const page = overview(node);
		const scope = page ? docsScope(page.url) : undefined;
		if (scope?.kind !== "package-version") return undefined;
		const name = `@packall/${scope.pkg} ${scope.version}`;
		if (scope.version === "next") return `${name} (unreleased)`;
		const latest = packageDefaultsFromTree(docs.getPageTree())[scope.pkg] === scope.version;
		return latest ? `${name} (latest)` : name;
	};

	// Replacing `renderName` replaces Fumadocs' default for every node, so the
	// default is restated here for the nodes that are not editions.
	const renderName = (node: Node | Root): string => {
		const edition = editionName(node);
		if (edition) return edition;
		if (node.type === "page") {
			const title = docs.getNodePage(node)?.data.title;
			if (title) return title;
		} else if (node.type !== "separator") {
			const title = docs.getNodeMeta(node)?.data.title;
			if (title) return title;
		}
		return typeof node.name === "string" ? node.name : "";
	};

	// An edition has no description of its own, so it takes its overview page's.
	const renderDescription = (node: Root | Folder | Item): string => {
		const page = overview(node);
		if (page) return docs.getNodePage(page)?.data.description ?? "";
		const description =
			node.type === "page"
				? docs.getNodePage(node)?.data.description
				: docs.getNodeMeta(node)?.data.description;
		return description ?? (typeof node.description === "string" ? node.description : "");
	};

	return llms(docs, {
		renderName,
		renderDescription,
		renderUrl: (item) => absoluteUrl(item.url),
		renderPage,
		section: (folder) => (folder.root === "version" ? { collapse: true } : false),
	});
}
