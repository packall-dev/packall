import type { DistHash, IndexFile, PackageDist } from "@packall/core";
import { HashEncoding } from "@packall/core";
import { normalizeName } from "./names.js";
import type { PypiManifest } from "./project-page.js";

/** The directory a bundle's PEP 503 index sits in, which pip's `--index-url` names. */
export const SIMPLE_DIRECTORY = "simple";

/** Where a file sits in the index: in its project's directory, beside the project's page. */
export const simplePath = (name: string, dist: PackageDist): string =>
	`${SIMPLE_DIRECTORY}/${normalizeName(name)}/${dist.filename}`;

/** Orders two strings by code unit, the same on every host. */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** `text` with the characters HTML gives a meaning written as references. */
const escaped = (text: string): string =>
	text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");

/** A page of the index, with the repository version PEP 629 has it declare. */
const page = (title: string, links: ReadonlyArray<string>): string =>
	[
		"<!DOCTYPE html>",
		"<html>",
		"<head>",
		'<meta name="pypi:repository-version" content="1.0">',
		`<title>${escaped(title)}</title>`,
		"</head>",
		"<body>",
		`<h1>${escaped(title)}</h1>`,
		...links.map((link) => `${link}<br>`),
		"</body>",
		"</html>",
		"",
	].join("\n");

/**
 * The algorithms pip reads from a link's fragment, in the order one is
 * chosen: sha256 first, as PEP 503 asks, then the strongest of the rest.
 * pip ignores a fragment naming any other, so the file would go unchecked.
 */
const FRAGMENT_ALGORITHMS = ["sha256", "sha512", "sha384", "sha224", "sha1", "md5"];

/** The fragment a link carries for pip to check the file against, or none where no hex digest is one pip reads. */
const hashFragment = (hashes: ReadonlyArray<DistHash>): string => {
	const hex = hashes.filter((hash) => hash.encoding === HashEncoding.Hex);
	for (const algorithm of FRAGMENT_ALGORITHMS) {
		const hash = hex.find((each) => each.algorithm === algorithm);
		if (hash !== undefined) return `#${algorithm}=${hash.digest}`;
	}
	return "";
};

/** A project page's link to one file, relative to the page. */
const fileLink = (manifest: PypiManifest, dist: PackageDist): string => {
	const requiresPython = manifest.metadata.requiresPython[dist.tarball] ?? "";
	const attribute =
		requiresPython === "" ? "" : ` data-requires-python="${escaped(requiresPython)}"`;
	const href = `${encodeURIComponent(dist.filename)}${hashFragment(dist.hashes)}`;
	return `<a href="${escaped(href)}"${attribute}>${escaped(dist.filename)}</a>`;
};

/**
 * A PEP 503 index of `manifests`: a root page linking each project's page,
 * and a page for each project linking its files, which sit beside it. Every
 * link is relative, so the index works wherever its directory is placed, and
 * each link to a file carries the file's sha256 and its `requires-python`.
 */
export const simpleIndex = (manifests: ReadonlyArray<PypiManifest>): ReadonlyArray<IndexFile> => {
	const projects = new Map<string, Array<{ manifest: PypiManifest; dist: PackageDist }>>();
	for (const manifest of manifests) {
		const project = normalizeName(manifest.name);
		const files = projects.get(project) ?? [];
		files.push(...manifest.dists.map((dist) => ({ manifest, dist })));
		projects.set(project, files);
	}

	const names = [...projects.keys()].toSorted();
	return [
		{
			path: `${SIMPLE_DIRECTORY}/index.html`,
			contents: page(
				"Simple index",
				names.map(
					(name) =>
						`<a href="${escaped(encodeURIComponent(name))}/">${escaped(name)}</a>`,
				),
			),
		},
		...names.map((name) => ({
			path: `${SIMPLE_DIRECTORY}/${name}/index.html`,
			contents: page(
				`Links for ${name}`,
				(projects.get(name) ?? [])
					.toSorted((a, b) => compare(a.dist.filename, b.dist.filename))
					.map(({ manifest, dist }) => fileLink(manifest, dist)),
			),
		})),
	];
};
