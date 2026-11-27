import type { Folder, Item, Node, Root } from "fumadocs-core/page-tree";
import { llms } from "fumadocs-core/source";
import type { LoaderConfig, LoaderOutput } from "fumadocs-core/source";

import { absoluteUrl } from "@/lib/seo";
import { docsScope, packageDefaultsFromTree } from "./versions";

function overview(node: Node | Root): Item | undefined {
	if (node.type !== "folder" || node.root !== "version") return undefined;
	return node.index ?? node.children.find((child): child is Item => child.type === "page");
}

/**
 * The `llms.txt` files and page Markdown of `docs`. `/llms.txt` links each package edition once, to
 * the edition's own `llms.txt` and `llms-full.txt`.
 */
export function docsLlmsOf<C extends LoaderConfig>(
	docs: LoaderOutput<C>,
	renderPage: (page: C["page"]) => Promise<string>,
) {
	const editionName = (node: Node | Root): string | undefined => {
		const page = overview(node);
		const scope = page ? docsScope(page.url) : undefined;
		if (scope?.kind !== "package-version") return undefined;
		const name = `@packall/${scope.pkg} ${scope.version}`;
		if (scope.version === "next") return `${name} (unreleased)`;
		const latest = packageDefaultsFromTree(docs.getPageTree())[scope.pkg] === scope.version;
		return latest ? `${name} (latest)` : name;
	};

	// Setting `renderName` drops Fumadocs' default for every node, so it is restated here.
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
