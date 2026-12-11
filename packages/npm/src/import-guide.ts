import type { ImportGuideSection } from "@packall/core";
import { Layout, MANIFEST_FILE } from "@packall/core";

/**
 * npm's part of the import guide written into each bundle.
 *
 * Layout-aware, because the instructions genuinely differ — a registry-layout
 * tree uploads into Artifactory as it stands and a flat directory does not, and
 * a guide that said otherwise would be discovered to be wrong by somebody who
 * can no longer look anything up.
 *
 * `directory` is where the bundle keeps the tarballs, when not at its root.
 */
export const importGuideSection = (
	layout: Layout,
	packageCount: number,
	directory?: string,
): ImportGuideSection =>
	layout === Layout.Flat
		? flatSection(packageCount, directory)
		: treeSection(
				packageCount,
				directory === undefined ? "bundle" : `bundle/${directory}`,
				// A bundle that nests by ecosystem in `dir` is already the tree.
				// Without a directory the text stays as it was for every layout.
				directory === undefined || layout !== Layout.Dir,
			);

/**
 * The tree's text, where `tree` is the tree's path from the directory the
 * commands run in, and `archived` says whether it is unpacked first.
 */
const treeSection = (
	packageCount: number,
	tree: string,
	archived: boolean,
): ImportGuideSection => ({
	contents: `${packageCount} package tarball(s), laid out exactly as an npm registry serves them:

    <package-name>/-/<file>.tgz
    @<scope>/<name>/-/<file>.tgz`,
	instructions: `## JFrog Artifactory

${archived ? "Unpack, then upload" : "Upload"} the tree into a **local npm** repository. The layout already
matches what Artifactory expects, so no path rewriting is needed:

${archived ? "    tar -xzf <this-bundle>.tgz -C ./bundle\n" : ""}    jf rt upload "${tree}/(**)" "<npm-local-repo>/{1}" --flat=false

## Verdaccio / Nexus / any npm registry

Publish each tarball individually:

    find ./${tree} -name '*.tgz' -exec npm publish --registry <url> {} \\;

## Verifying before import

    node -e "const m=require('./bundle/${MANIFEST_FILE}');console.log(m.packages.length+' packages')"

Every entry in ${MANIFEST_FILE} carries the integrity string the source registry
advertised, and each tarball was checked against it at download time.`,
});

const flatSection = (packageCount: number, directory: string | undefined): ImportGuideSection => ({
	contents: `${packageCount} package tarball(s), side by side in this one directory:

    <name>@<version>.tgz
    @<scope>-<name>@<version>.tgz`,
	instructions: `## Publishing into a registry

\`npm publish\` reads each package's name and version from the \`package.json\`
inside its tarball, so neither the file names nor the order matter:

    for f in ${directory === undefined ? "" : `${directory}/`}*.tgz; do npm publish --registry <url> "$f"; done

For a tree that uploads into Artifactory as it stands, use --layout dir instead.

## Verifying before import

    node -e "const m=require('./${MANIFEST_FILE}');console.log(m.packages.length+' packages')"

Every entry in ${MANIFEST_FILE} carries the integrity string the source registry
advertised, and each tarball was checked against it at download time.`,
});
