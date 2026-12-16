import type { ImportGuideSection, IndexFile } from "./ecosystem/ecosystem.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf } from "./ecosystem/ecosystems.js";
import { Layout } from "./enums/layout.js";
import type { PackageDist, PackageManifest } from "./registry.js";

type PackageIdentity = {
	readonly ecosystem: string;
	readonly name: string;
	readonly version: string;
};

/** File name of the version 2 manifest. */
export const MANIFEST_FILE = "bundle-manifest.json";
export const FILE_REPORT = "bundle-files.json";
export const DEFAULT_TOOL_NAME = "packall";

/** File name of the short import guide that ships inside every bundle. */
export const README_FILE = "IMPORT.md";

const ARCHIVE_EXTENSION = ".tgz";

/**
 * Stands for the `:` between an ecosystem's id and a package as it prints,
 * in an archive's name: a colon is not allowed in a Windows file name.
 */
const PREFIX_IN_FILE_NAME = "+";

/**
 * Whether a tree holding `packages` keeps each ecosystem's files in a
 * directory named for its id: exactly when they come from more than one.
 */
export const nestsByEcosystem = (
	packages: ReadonlyArray<{ readonly ecosystem: string }>,
): boolean => new Set(packages.map((pkg) => pkg.ecosystem)).size > 1;

export const placed = (ecosystem: string, path: string, nested: boolean): string =>
	nested ? `${ecosystem}/${path}` : path;

/**
 * The path of one file in a tree laid out the way its ecosystem's registries
 * serve it, under the ecosystem's own directory when the tree is `nested`.
 * The separator is `/` on every host, because these become tar entry names
 * and tar entries are always POSIX.
 */
export const treePath = (
	pkg: PackageIdentity,
	dist: PackageDist,
	ecosystems: Ecosystems,
	nested = false,
): string =>
	placed(pkg.ecosystem, ecosystemOf(pkg.ecosystem, ecosystems).treePath(pkg.name, dist), nested);

/**
 * The path of one file within a bundle. The one place the two shapes are
 * chosen between, so a manifest and the tree it describes cannot drift apart.
 *
 * `flat` keeps a file name and no directories but the ecosystem's own in a
 * `nested` bundle, and that name is the ecosystem's to choose: with the
 * directories gone it is all there is to tell two files apart.
 */
export const bundlePath = (
	layout: Layout,
	pkg: PackageIdentity,
	dist: PackageDist,
	ecosystems: Ecosystems,
	nested = false,
): string =>
	layout === Layout.Flat
		? placed(
				pkg.ecosystem,
				ecosystemOf(pkg.ecosystem, ecosystems).flatFileName(pkg.name, pkg.version, dist),
				nested,
			)
		: treePath(pkg, dist, ecosystems, nested);

/**
 * The files each ecosystem writes beside its packages in a tree holding
 * `packages`, such as an index an installer reads, each at its path in the
 * tree. Every layout but `flat` writes them.
 */
export const indexFiles = (
	packages: ReadonlyArray<{ readonly ecosystem: string; readonly manifest: PackageManifest }>,
	ecosystems: Ecosystems,
	nested = nestsByEcosystem(packages),
): ReadonlyArray<IndexFile> => {
	const byEcosystem = new Map<string, Array<PackageManifest>>();
	for (const pkg of packages) {
		const manifests = byEcosystem.get(pkg.ecosystem);
		if (manifests === undefined) byEcosystem.set(pkg.ecosystem, [pkg.manifest]);
		else manifests.push(pkg.manifest);
	}

	return [...byEcosystem].flatMap(([id, manifests]) =>
		ecosystemOf(id, ecosystems)
			.indexFiles(manifests)
			.map((file) => ({ path: placed(id, file.path, nested), contents: file.contents })),
	);
};

/**
 * Name of the archive produced for one root in `per-spec` layout: the root as
 * it prints, made safe as a file name by its ecosystem, and the engine's own
 * archive extension. A root of an ecosystem other than the run's default
 * prints with its id, which the name joins with `+`:
 * `pypi+requests==2.32.3.tgz`.
 *
 * Throws when `ecosystems` has no ecosystem with the root's id, which a root
 * resolved in the same run always has.
 */
export const perSpecArchiveName = (
	root: { readonly ecosystem: string; readonly name: string; readonly version: string },
	ecosystems: Ecosystems,
): string => {
	const ecosystem = ecosystemOf(root.ecosystem, ecosystems);
	const name = ecosystem.fileSafeName(root.name, root.version);
	const printed =
		ecosystem === ecosystems.default ? name : `${ecosystem.id}${PREFIX_IN_FILE_NAME}${name}`;
	return `${printed}${ARCHIVE_EXTENSION}`;
};

/** Name of the archive produced in `single` layout. */
export const singleArchiveName = (base = "bundle"): string => `${base}${ARCHIVE_EXTENSION}`;

/**
 * One ecosystem's part of the import guide, and the directory of the bundle
 * its files sit in when the bundle keeps each ecosystem's apart.
 */
export type PlacedGuideSection = ImportGuideSection & {
	readonly directory?: string | undefined;
};

/** A section's headings, each moved one level down. */
const demoted = (markdown: string): string => markdown.replaceAll(/^(#{1,5}) /gm, "#$1 ");

/**
 * The import guide written into each bundle: a title, what each ecosystem says
 * the bundle holds, when and by what it was made, then each ecosystem's
 * instructions.
 *
 * A section with a `directory` opens its contents with the directory's name,
 * and its instructions sit beneath a heading naming it, with their own
 * headings one level down.
 *
 * Kept short and copy-pasteable on purpose: whoever opens this is mid-task on a
 * restricted network and does not want prose.
 */
export const importGuide = (options: {
	/** One for each ecosystem with a package in the bundle. */
	readonly sections: ReadonlyArray<PlacedGuideSection>;
	readonly createdAt: string;
	/** Producer recorded in the bundle. Defaults to `packall`.
	 * @since next
	 */
	readonly toolName?: string | undefined;
	readonly toolVersion: string;
	/** Name of the file inventory when the bundle uses a file report. */
	readonly fileReport?: string;
}): string =>
	`${[
		"# Importing this bundle",
		...options.sections.map(({ contents, directory }) =>
			directory === undefined ? contents : `\`${directory}/\`: ${contents}`,
		),
		`Created ${options.createdAt} by ${options.toolName ?? DEFAULT_TOOL_NAME} ${options.toolVersion}.\n` +
			(options.fileReport === undefined
				? `See ${MANIFEST_FILE} for the full list with checksums.`
				: `See ${options.fileReport} for the list of files.`),
		...options.sections.map(({ instructions, directory }) =>
			directory === undefined ? instructions : `## ${directory}/\n\n${demoted(instructions)}`,
		),
	].join("\n\n")}\n`;
