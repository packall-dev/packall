import type { ImportGuideSection } from "./ecosystem/ecosystem.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf } from "./ecosystem/ecosystems.js";
import { Layout } from "./enums/layout.js";
import type { PackageDist } from "./registry.js";

/** A package at one version, and the ecosystem whose rules name its files. */
type PackageIdentity = {
	readonly ecosystem: string;
	readonly name: string;
	readonly version: string;
};

/** File name of the manifest that ships inside every bundle. */
export const MANIFEST_FILE = "bundle-manifest.json";

/** File name of the short import guide that ships inside every bundle. */
export const README_FILE = "IMPORT.md";

/** The extension of an archive the engine builds. */
const ARCHIVE_EXTENSION = ".tgz";

/**
 * The path of one file in a tree laid out the way its ecosystem's registries
 * serve it. The separator is `/` on every host, because these become tar
 * entry names and tar entries are always POSIX.
 *
 * Downloads are staged at the same path, so `dir` and `single` write the
 * staging tree out as it stands.
 */
export const treePath = (pkg: PackageIdentity, dist: PackageDist, ecosystems: Ecosystems): string =>
	ecosystemOf(pkg.ecosystem, ecosystems).treePath(pkg.name, dist);

/**
 * The path of one file within a bundle. The one place the two shapes are
 * chosen between, so a manifest and the tree it describes cannot drift apart.
 *
 * `flat` keeps a file name and no directories, and that name is the
 * ecosystem's to choose: with the directories gone it is all there is to tell
 * two files apart.
 */
export const bundlePath = (
	layout: Layout,
	pkg: PackageIdentity,
	dist: PackageDist,
	ecosystems: Ecosystems,
): string =>
	layout === Layout.Flat
		? ecosystemOf(pkg.ecosystem, ecosystems).flatFileName(pkg.name, pkg.version, dist)
		: treePath(pkg, dist, ecosystems);

/**
 * Name of the archive produced for one root in `per-spec` layout: the name its
 * ecosystem gives the root as a file, and the engine's own archive extension.
 *
 * Throws when `ecosystems` has no ecosystem with the root's id, which a root
 * resolved in the same run always has.
 */
export const perSpecArchiveName = (
	root: { readonly ecosystem: string; readonly name: string; readonly version: string },
	ecosystems: Ecosystems,
): string =>
	`${ecosystemOf(root.ecosystem, ecosystems).fileSafeName(root.name, root.version)}${ARCHIVE_EXTENSION}`;

/** Name of the archive produced in `single` layout. */
export const singleArchiveName = (base = "bundle"): string => `${base}${ARCHIVE_EXTENSION}`;

/**
 * The import guide written into each bundle: a title, what each ecosystem says
 * the bundle holds, when and by what it was made, then each ecosystem's
 * instructions.
 *
 * Kept short and copy-pasteable on purpose: whoever opens this is mid-task on a
 * restricted network and does not want prose.
 */
export const importGuide = (options: {
	/** One for each ecosystem with a package in the bundle. */
	readonly sections: ReadonlyArray<ImportGuideSection>;
	readonly createdAt: string;
	readonly toolVersion: string;
}): string =>
	`${[
		"# Importing this bundle",
		...options.sections.map((section) => section.contents),
		`Created ${options.createdAt} by packall ${options.toolVersion}.\n` +
			`See ${MANIFEST_FILE} for the full list with checksums.`,
		...options.sections.map((section) => section.instructions),
	].join("\n\n")}\n`;
