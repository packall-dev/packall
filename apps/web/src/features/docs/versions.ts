import { visit } from "fumadocs-core/page-tree";
import type { Folder, Node, Root } from "fumadocs-core/page-tree";

export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[\da-zA-Z.-]+)?(?:\+[\da-zA-Z.-]+)?$/;
const SEMVER_PARTS_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([\da-zA-Z.-]+))?(?:\+[\da-zA-Z.-]+)?$/;

type RedirectTarget =
	| { readonly path: string }
	| {
			readonly pkg: string;
			readonly versioned: string;
			/** An edition to redirect to instead of the package's default. */
			readonly version?: string;
	  };

const legacyRedirects: Readonly<Record<string, RedirectTarget>> = {
	"/docs/api": { pkg: "core", versioned: "integration" },
	"/docs/api#run-the-command-itself": { pkg: "cli", versioned: "integration" },
	"/docs/api#present-the-command-surface": { pkg: "cli", versioned: "integration" },
	"/docs/api#build-a-command-of-your-own": {
		pkg: "cli",
		versioned: "integration",
		version: "next",
	},
	"/docs/changelog/cli": { path: "/docs/cli/changelog" },
	"/docs/changelog/cli-core": { path: "/docs/cli-core/changelog" },
	"/docs/changelog/core": { path: "/docs/core/changelog" },
	"/docs/changelog/npm": { path: "/docs/npm/changelog" },
	"/docs/changelog/pypi": { path: "/docs/pypi/changelog" },
	"/docs/changelog/registry-npm": { path: "/docs/registry-npm/changelog" },
	"/docs/changelog/web": { path: "/docs/changelog" },
	"/docs/reference/cli": { pkg: "cli", versioned: "reference/cli" },
	"/docs/reference/json": { pkg: "cli", versioned: "reference/json" },
	"/docs/api/cli": { pkg: "cli", versioned: "api" },
	"/docs/api/cli/node": { pkg: "cli", versioned: "api/node" },
	"/docs/api/cli-core": { pkg: "cli-core", versioned: "api" },
	"/docs/api/cli-core/node": { pkg: "cli-core", versioned: "api/node" },
	"/docs/api/core": { pkg: "core", versioned: "api" },
	"/docs/api/core/node": { pkg: "core", versioned: "api/node" },
	"/docs/api/npm": { pkg: "npm", versioned: "api" },
	"/docs/api/npm/node": { pkg: "npm", versioned: "api/node" },
	"/docs/api/npm/command": { pkg: "npm", versioned: "api/command" },
	"/docs/api/pypi": { pkg: "pypi", versioned: "api" },
	"/docs/api/pypi/node": { pkg: "pypi", versioned: "api/node" },
	"/docs/api/pypi/command": { pkg: "pypi", versioned: "api/command" },
	"/docs/api/registry-npm": { pkg: "registry-npm", versioned: "api" },
	"/docs/api/registry-npm/node": { pkg: "registry-npm", versioned: "api/node" },
};

export const legacyDocsPaths = [
	...new Set(Object.keys(legacyRedirects).map((path) => path.split("#")[0] ?? path)),
];

type SemverParts = {
	readonly major: number;
	readonly minor: number;
	readonly patch: number;
	readonly prerelease: string | undefined;
};

function parseSemver(version: string): SemverParts | undefined {
	const match = SEMVER_PARTS_RE.exec(version);
	if (!match) return undefined;
	return {
		major: Number(match[1]),
		minor: Number(match[2]),
		patch: Number(match[3]),
		prerelease: match[4],
	};
}

export function isStableVersion(version: string): boolean {
	const parsed = parseSemver(version);
	return parsed !== undefined && parsed.prerelease === undefined;
}

function compareIdentifier(partA: string, partB: string): number {
	const numA = /^\d+$/.test(partA);
	const numB = /^\d+$/.test(partB);
	if (numA && numB) return Number(partB) - Number(partA);
	if (numA !== numB) return numA ? 1 : -1;
	return partA < partB ? 1 : -1;
}

function comparePrerelease(preA: string | undefined, preB: string | undefined): number {
	if (preA === preB) return 0;
	if (!preA) return -1;
	if (!preB) return 1;
	const segsA = preA.split(".");
	const segsB = preB.split(".");
	const maxLen = Math.max(segsA.length, segsB.length);
	for (let i = 0; i < maxLen; i += 1) {
		const partA = segsA[i];
		const partB = segsB[i];
		if (partA === partB) continue;
		if (partA === undefined) return 1;
		if (partB === undefined) return -1;
		return compareIdentifier(partA, partB);
	}
	return 0;
}

function compareNonSemver(a: string, b: string): number {
	if (a === "next") return 1;
	if (b === "next") return -1;
	return a.localeCompare(b);
}

/** Sorts released semver strings newest-first, placing `next` after released versions. */
export function compareVersions(a: string, b: string): number {
	if (a === b) return 0;
	const parsedA = parseSemver(a);
	const parsedB = parseSemver(b);
	if (!parsedA || !parsedB) {
		return !parsedA && !parsedB ? compareNonSemver(a, b) : !parsedA ? 1 : -1;
	}
	const diff =
		parsedB.major - parsedA.major ||
		parsedB.minor - parsedA.minor ||
		parsedB.patch - parsedA.patch;
	return diff !== 0 ? diff : comparePrerelease(parsedA.prerelease, parsedB.prerelease);
}

/** Returns the newest released semver in `versions`, or falls back to the first sorted entry. */
export function defaultEdition(versions: readonly string[]): string | undefined {
	if (versions.length === 0) return undefined;
	const released = versions
		.filter((version) => SEMVER_RE.test(version))
		.toSorted(compareVersions);
	if (released[0] !== undefined) return released[0];
	return versions.toSorted(compareVersions)[0];
}

/** Formats a changelog version heading as a Fumadocs anchor ID (e.g. `0.6.0` -> `060`). */
export function versionAnchor(version: string): string {
	return version
		.toLowerCase()
		.replace(/[^a-z0-9-\s]/g, "")
		.replace(/\s+/g, "-");
}

export function hasLegacyFragments(pathname: string): boolean {
	const clean = pathname.replace(/\/+$/, "");
	return Object.keys(legacyRedirects).some((key) => key.startsWith(`${clean}#`));
}

function firstPageUrl(nodes: readonly Node[]): string | undefined {
	for (const node of nodes) {
		if (node.type === "page") return node.url;
		if (node.type === "folder") {
			if (node.index) return node.index.url;
			const nested = firstPageUrl(node.children);
			if (nested) return nested;
		}
	}
	return undefined;
}

/** Extracts the package directory slug from a package root folder. */
export function packageSlugFromFolder(folder: Folder): string | undefined {
	const sampleUrl = folder.index?.url ?? firstPageUrl(folder.children);
	if (sampleUrl) {
		const [, docs, pkg] = sampleUrl.split(/[?#]/)[0]?.split("/") ?? [];
		if (docs === "docs" && pkg) return pkg;
	}
	if (folder.$id) {
		const stripped = folder.$id.includes(":")
			? folder.$id.slice(folder.$id.lastIndexOf(":") + 1)
			: folder.$id;
		const firstSegment = stripped.split("/")[0];
		if (firstSegment) return firstSegment;
	}
	return undefined;
}

/** Extracts the version directory slug from a version root folder. */
function versionFromFolder(folder: Folder): string | undefined {
	const sampleUrl = folder.index?.url ?? firstPageUrl(folder.children);
	if (sampleUrl) {
		const match = /^\/docs\/[^/]+\/versions\/([^/#?]+)/.exec(sampleUrl);
		if (match?.[1]) return match[1];
	}
	if (folder.$id) {
		const stripped = folder.$id.includes(":")
			? folder.$id.slice(folder.$id.lastIndexOf(":") + 1)
			: folder.$id;
		const parts = stripped.split("/");
		const last = parts.at(-1);
		if (last) return last;
	}
	return undefined;
}

function collectVersionFolders(nodes: readonly Node[]): Folder[] {
	const found: Folder[] = [];
	for (const node of nodes) {
		if (node.type !== "folder") continue;
		if (node.root === "version") {
			found.push(node);
			continue;
		}
		found.push(...collectVersionFolders(node.children));
	}
	return found;
}

/** Collects every package's available version slugs from a Fumadocs page tree, sorted newest-first. */
export function packageVersionsFromTree(tree: Root): Record<string, string[]> {
	const result: Record<string, string[]> = {};
	visit(tree, (node) => {
		if (node.type !== "folder" || node.root !== "package") return;
		const pkg = packageSlugFromFolder(node);
		if (!pkg) return;
		const versions = collectVersionFolders(node.children)
			.map(versionFromFolder)
			.filter((version): version is string => version !== undefined);
		result[pkg] = [...new Set(versions)].toSorted(compareVersions);
	});
	return result;
}

/** Derives each package's default released edition from a Fumadocs page tree. */
export function packageDefaultsFromTree(tree: Root): Record<string, string> {
	const versionsByPackage = packageVersionsFromTree(tree);
	const defaults: Record<string, string> = {};
	for (const [pkg, versions] of Object.entries(versionsByPackage)) {
		const fallback = defaultEdition(versions);
		if (fallback) defaults[pkg] = fallback;
	}
	return defaults;
}

function resolveLegacyAlias(
	alias: RedirectTarget,
	suffix: string,
	defaults: Readonly<Record<string, string>>,
): string | undefined {
	if ("path" in alias) return `${alias.path}${suffix}`;
	const version =
		alias.version ?? (Object.hasOwn(defaults, alias.pkg) ? defaults[alias.pkg] : undefined);
	return version
		? `/docs/${alias.pkg}/versions/${version}/${alias.versioned}${suffix}`
		: undefined;
}

/** Resolves legacy aliases and bare `/docs/<package>` entries to their canonical versioned URLs. */
export function resolveLegacyOrPackagePath(
	href: string,
	defaults: Readonly<Record<string, string>>,
): string {
	const rawPathname = href.split(/[?#]/)[0] ?? href;
	const pathname = rawPathname.replace(/\/+$/, "");
	if (pathname !== "/docs" && !pathname.startsWith("/docs/")) return href;

	const suffix = href.slice(rawPathname.length);
	const fragment = href.includes("#") ? href.slice(href.indexOf("#")) : "";
	const alias = legacyRedirects[pathname + fragment] ?? legacyRedirects[pathname];
	if (alias) return resolveLegacyAlias(alias, suffix, defaults) ?? href;

	const segments = pathname.slice("/docs/".length).split("/");
	const pkg = segments.length === 1 ? segments[0] : undefined;
	if (pkg && Object.hasOwn(defaults, pkg)) {
		return `/docs/${pkg}/versions/${defaults[pkg]}${suffix}`;
	}
	return href;
}

/**
 * `pages` without any at a bare `/docs/<package>` path, which redirects to the package's default
 * edition, so search results and the sitemap list real content only.
 */
export function indexablePages<Page extends { readonly slugs: readonly string[] }>(
	pages: readonly Page[],
	packageSlugs: ReadonlySet<string>,
): Page[] {
	return pages.filter(
		(page) => !(page.slugs.length === 1 && packageSlugs.has(page.slugs[0] ?? "")),
	);
}

export type DocsScope =
	| { readonly kind: "general" }
	| { readonly kind: "package-root"; readonly pkg: string }
	| { readonly kind: "package-version"; readonly pkg: string; readonly version: string };

/** Classifies a documentation URL into general, package-root, or package-version layout scope. */
export function docsScope(path: string, packageSlugs?: ReadonlySet<string>): DocsScope {
	const clean = path.split(/[?#]/)[0]?.replace(/\/+$/, "") ?? "";
	const segments = clean.split("/").filter(Boolean);
	if (segments[0] !== "docs") return { kind: "general" };
	const pkg = segments[1];
	if (!pkg) return { kind: "general" };
	if (packageSlugs && !packageSlugs.has(pkg)) return { kind: "general" };
	if (segments[2] === "versions" && segments[3]) {
		return { kind: "package-version", pkg, version: segments[3] };
	}
	if (packageSlugs || segments[2] === "changelog") {
		return { kind: "package-root", pkg };
	}
	return { kind: "general" };
}

export function searchIndexTags(
	path: string,
	versionsByPackage: Readonly<Record<string, readonly string[]>>,
	defaults: Readonly<Record<string, string>>,
): string[] {
	const scope = docsScope(path, new Set(Object.keys(versionsByPackage)));
	if (scope.kind === "general") return ["general", "latest"];
	if (scope.kind === "package-root") {
		return [
			"latest",
			scope.pkg,
			...(versionsByPackage[scope.pkg] ?? []).map((v) => `${scope.pkg}/${v}`),
		];
	}
	const tags = [`${scope.pkg}/${scope.version}`, scope.pkg];
	if (defaults[scope.pkg] === scope.version) tags.push("latest");
	return tags;
}

/**
 * A page title that names the package and edition it documents, so `Overview` under the CLI's
 * 0.6.1 edition reads `Overview · @packall/cli 0.6.1`. General pages keep their title.
 */
export function docsPageTitle(title: string, path: string): string {
	const scope = docsScope(path);
	if (scope.kind === "general") return title;
	const pkg = `@packall/${scope.pkg}`;
	const label = scope.kind === "package-version" ? `${pkg} ${scope.version}` : pkg;
	return title.startsWith(pkg) ? `${label}${title.slice(pkg.length)}` : `${title} · ${label}`;
}

export type SearchTagOption = {
	readonly name: string;
	readonly value: string;
};

export function searchTagsForPath(pathname: string): {
	readonly defaultTag: string;
	readonly tags: Array<SearchTagOption>;
} {
	const scope = docsScope(pathname);
	if (scope.kind === "package-version") {
		return {
			defaultTag: `${scope.pkg}/${scope.version}`,
			tags: [
				{
					name: `@packall/${scope.pkg} ${scope.version}`,
					value: `${scope.pkg}/${scope.version}`,
				},
				{ name: `@packall/${scope.pkg}`, value: scope.pkg },
				{ name: "Latest", value: "latest" },
				{ name: "General", value: "general" },
			],
		};
	}
	if (scope.kind === "package-root") {
		return {
			defaultTag: scope.pkg,
			tags: [
				{ name: `@packall/${scope.pkg}`, value: scope.pkg },
				{ name: "Latest", value: "latest" },
				{ name: "General", value: "general" },
			],
		};
	}
	return {
		defaultTag: "latest",
		tags: [
			{ name: "Latest", value: "latest" },
			{ name: "General", value: "general" },
		],
	};
}

function folderLabel(folder: Folder, fallback: string): string {
	return typeof folder.name === "string" && folder.name.length > 0 ? folder.name : fallback;
}

function folderLabels(folders: readonly Folder[]): string[] {
	const labels: string[] = [];
	for (const folder of folders) {
		if (typeof folder.name === "string" && folder.name.length > 0) {
			labels.push(folder.name);
		}
	}
	return labels;
}

function matchFolderNode(node: Node, targetUrl: string): Folder[] | undefined {
	if (node.type !== "folder" || node.root) return undefined;
	if (node.index?.url === targetUrl) {
		return node.index.name === node.name ? [] : [node];
	}
	const nested = findPageFolders(node.children, targetUrl);
	return nested ? [node, ...nested] : undefined;
}

function findPageFolders(nodes: readonly Node[], targetUrl: string): Folder[] | undefined {
	for (const node of nodes) {
		if (node.type === "page" && node.url === targetUrl) return [];
		const matched = matchFolderNode(node, targetUrl);
		if (matched) return matched;
	}
	return undefined;
}

function findPackageFolder(tree: Root, pkg: string): Folder | undefined {
	let matched: Folder | undefined;
	visit(tree, (node) => {
		if (matched || node.type !== "folder" || node.root !== "package") return;
		if (packageSlugFromFolder(node) === pkg) matched = node;
	});
	return matched;
}

function packageVersionBreadcrumbs(
	pkgFolder: Folder | undefined,
	pkgLabel: string,
	version: string,
	cleanUrl: string,
): string[] {
	const versionFolder = pkgFolder
		? collectVersionFolders(pkgFolder.children).find(
				(folder) => versionFromFolder(folder) === version,
			)
		: undefined;
	const defaultVersionLabel = version === "next" ? "Next" : version;
	const versionLabel = versionFolder
		? folderLabel(versionFolder, defaultVersionLabel)
		: defaultVersionLabel;
	const inner =
		versionFolder && versionFolder.index?.url !== cleanUrl
			? (findPageFolders(versionFolder.children, cleanUrl) ?? [])
			: [];
	return [pkgLabel, versionLabel, ...folderLabels(inner)];
}

/** Builds scope-aware breadcrumb segments (`General` or `@packall/<pkg>` + edition + section). */
export function searchBreadcrumbs(
	url: string,
	tree: Root,
	packageSlugs?: ReadonlySet<string>,
): string[] {
	const cleanUrl = url.split(/[?#]/)[0]?.replace(/\/+$/, "") || "/";
	const scope = docsScope(cleanUrl, packageSlugs);
	if (scope.kind === "general") {
		return ["General", ...folderLabels(findPageFolders(tree.children, cleanUrl) ?? [])];
	}
	const pkgFolder = findPackageFolder(tree, scope.pkg);
	const pkgLabel = pkgFolder
		? folderLabel(pkgFolder, `@packall/${scope.pkg}`)
		: `@packall/${scope.pkg}`;
	if (scope.kind === "package-root") {
		const inner = pkgFolder ? (findPageFolders(pkgFolder.children, cleanUrl) ?? []) : [];
		return [pkgLabel, ...folderLabels(inner)];
	}
	return packageVersionBreadcrumbs(pkgFolder, pkgLabel, scope.version, cleanUrl);
}

function orderPackageChildren(node: Folder): void {
	const versionContainers: Node[] = [];
	const otherNodes: Node[] = [];
	for (const child of node.children) {
		if (child.type !== "folder") {
			otherNodes.push(child);
			continue;
		}
		const versions = child.children.filter(
			(item): item is Folder => item.type === "folder" && item.root === "version",
		);
		if (versions.length === 0) {
			otherNodes.push(child);
			continue;
		}
		const others = child.children.filter(
			(item) => !(item.type === "folder" && item.root === "version"),
		);
		versions.sort((a, b) =>
			compareVersions(
				versionFromFolder(a) ?? a.$id ?? "",
				versionFromFolder(b) ?? b.$id ?? "",
			),
		);
		child.defaultOpen = true;
		child.children = [...versions, ...others];
		versionContainers.push(child);
	}
	node.children = [...versionContainers, ...otherNodes];
}

export const packageNavigation = {
	root(tree: Root) {
		tree.$id ??= "docs";
		// Package choices use their own defaults; projection is only valid between
		// versions of the same package, even when packages share a version number.
		visit(tree, (node) => {
			if (node.type !== "folder" || node.root !== "package") return;
			delete node.$ref;
			orderPackageChildren(node);
		});
		return tree;
	},
};

function pageUrls(nodes: readonly Node[], urls = new Set<string>()): Set<string> {
	for (const node of nodes) {
		if (node.type === "page") urls.add(node.url);
		if (node.type !== "folder") continue;
		if (node.index) urls.add(node.index.url);
		pageUrls(node.children, urls);
	}
	return urls;
}

type LatestRelease = {
	readonly version: string;
	/** The same page in that edition, or the edition's overview when it has no such page. */
	readonly href: string;
};

export type EditionNotice = {
	readonly kind: "unreleased" | "outdated";
	readonly pkg: string;
	readonly version: string;
	/** The package's latest release, or `undefined` when it has none yet. */
	readonly latest: LatestRelease | undefined;
};

/** What a page in an edition other than its package's latest release says about that release. */
export function editionNotice(
	path: string,
	tree: Root,
	defaults: Readonly<Record<string, string>>,
): EditionNotice | undefined {
	const scope = docsScope(path);
	if (scope.kind !== "package-version") return undefined;
	const { pkg, version } = scope;
	const fallback = Object.hasOwn(defaults, pkg) ? defaults[pkg] : undefined;
	// A package that has never been released falls back to `next` as its default.
	const released = fallback !== undefined && SEMVER_RE.test(fallback) ? fallback : undefined;
	const kind = version === "next" ? "unreleased" : "outdated";
	if (released === undefined) {
		return kind === "unreleased" ? { kind, pkg, version, latest: undefined } : undefined;
	}
	if (released === version) return undefined;

	const edition = (name: string) => `/docs/${pkg}/versions/${name}`;
	const clean = path.split(/[?#]/)[0]?.replace(/\/+$/, "") ?? "";
	const samePage = edition(released) + clean.slice(edition(version).length);
	return {
		kind,
		pkg,
		version,
		latest: {
			version: released,
			href: pageUrls(tree.children).has(samePage) ? samePage : edition(released),
		},
	};
}
