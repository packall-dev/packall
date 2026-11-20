import { visit } from "fumadocs-core/page-tree";
import type { Root } from "fumadocs-core/page-tree";

import aliases from "../../../content/legacy-docs.json" with { type: "json" };
import editions from "../../../content/package-editions.json" with { type: "json" };

export type PackageEditions = Record<
	string,
	{ default: string; editions: Record<string, { links: Record<string, string> }> }
>;
const catalog: PackageEditions = editions;
const legacy: Record<string, { path: string } | { package: string; page: string }> = aliases;
export const legacyDocsPaths = [
	...new Set(Object.keys(legacy).map((path) => path.split("#")[0] ?? path)),
];

export function editionLink(
	href: string,
	context = "/docs",
	packages: PackageEditions = catalog,
): string {
	const rawPathname = href.split(/[?#]/)[0] ?? href;
	const pathname = rawPathname.replace(/\/+$/, "");
	const suffix = href.slice(rawPathname.length);
	const fragment = href.includes("#") ? href.slice(href.indexOf("#")) : "";
	const alias = legacy[pathname + fragment] ?? legacy[pathname];
	if (alias && "path" in alias) return alias.path + suffix;
	const target =
		alias && "package" in alias
			? alias
			: { package: pathname.replace(/^\/docs\//, ""), page: "" };
	const pkg = Object.hasOwn(packages, target.package) ? packages[target.package] : undefined;
	if (!pkg) return href;
	const [, , owner, edition] = context.split("/");
	const version =
		owner === target.package && edition
			? edition
			: (packages[owner ?? ""]?.editions[edition ?? ""]?.links[target.package] ??
				pkg.default);
	return `/docs/${target.package}/${version}${target.page ? `/${target.page}` : ""}${suffix}`;
}

export function stableDocsPath(path: string, packages: PackageEditions = catalog): string {
	return editionLink(path, "/docs", packages);
}

export function hasLegacyFragments(pathname: string): boolean {
	return Object.keys(legacy).some((path) => path.startsWith(`${pathname}#`));
}

/** The package whose versioned documentation `path` is in, or `undefined` for general docs. */
export function docsPackage(path: string, packages: PackageEditions = catalog): string | undefined {
	const [, docs, pkg] = path.split(/[?#]/)[0]?.split("/") ?? [];
	return docs === "docs" && pkg && Object.hasOwn(packages, pkg) ? pkg : undefined;
}

export function docsTag(path: string, packages: PackageEditions = catalog): string {
	const [, , pkg, version] = path.split("/");
	return pkg && version && docsPackage(path, packages) ? `${pkg}/${version}` : "general";
}

export const packageNavigation = {
	root(tree: Root) {
		// Package choices use their own defaults; projection is only valid between
		// versions of the same package, even when packages share a version number.
		visit(tree, (node) => {
			if (node.type === "folder" && node.root === "package") delete node.$ref;
		});
		return tree;
	},
};
