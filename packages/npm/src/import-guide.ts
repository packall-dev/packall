import type { ImportGuideSection } from "@packall/core";
import { Layout, MANIFEST_FILE, README_FILE } from "@packall/core";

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
	fileReport?: string,
): ImportGuideSection => {
	const flat = layout === Layout.Flat;
	const fromRoot = fileReport !== undefined && (flat || layout === Layout.Dir);
	const root = flat || fromRoot ? "" : "bundle";
	const reportPath = root ? `./${root}/` : "./";
	const verification =
		fileReport === undefined
			? `    node -e "const m=require('${reportPath}${MANIFEST_FILE}');console.log(m.packages.length+' packages')"

Every entry in ${MANIFEST_FILE} carries the integrity string the source registry
advertised, and each tarball was checked against it at download time.`
			: `    node -e "const {files}=require('${reportPath}${fileReport}');console.log('Files:',files.length,'Verified:',files.filter(f=>f.verified).length)"

These counts cover the whole bundle. In ${fileReport}, \`files[].verified\`
is true when the file matched a checksum at bundle creation time.`;
	const files = [root, directory].filter(Boolean).join("/");
	const section = flat
		? flatSection(packageCount, files ? `${files}/` : "")
		: treeSection(packageCount, files || ".", unpackLines(layout, directory, fileReport));
	const start = fromRoot
		? `Run the npm commands from the directory containing \`${README_FILE}\`.\n\n`
		: "";
	return {
		...section,
		instructions: `${start}${section.instructions}\n\n## Verifying before import\n\n${verification}`,
	};
};

// Without a tag npm refuses a prerelease, or a version below one already published, as when a
// bundle holds two versions of a package. Provenance can only be generated in a CI provider, and
// a package whose `publishConfig` asks for it is otherwise refused.
//
// The loop publishes every file, then exits with 1 if npm refused any.
const PUBLISH_EACH =
	'do npm publish --tag bundled --no-provenance --registry <url> "$f" || s=1; done; exit $s';

const UNPACK = "    tar -xzf <this-bundle>.tgz -C ./bundle\n";

function unpackLines(layout: Layout, directory?: string, fileReport?: string) {
	// Preserve the standalone v2 guide verbatim, including its unpack step.
	if (directory === undefined && fileReport === undefined) return UNPACK;
	return layout === Layout.Dir ? "" : `    mkdir bundle\n${UNPACK}`;
}

/**
 * The tree's text, with its commands against the tree's path from the
 * directory they run in.
 */
const treeSection = (packageCount: number, tree: string, unpack: string): ImportGuideSection => {
	return {
		contents: `${packageCount} package tarball(s), laid out exactly as an npm registry serves them:

    <package-name>/-/<file>.tgz
    @<scope>/<name>/-/<file>.tgz`,
		instructions: `## JFrog Artifactory

${unpack === "" ? "Upload" : "Unpack, then upload"} the tree into a **local npm** repository. The layout already
matches what Artifactory expects, so no path rewriting is needed:

${unpack}    jf rt upload "${tree}/(**)" "<npm-local-repo>/{1}" --flat=false

## Verdaccio / Nexus / any npm registry

Publish each tarball individually:

    find ${tree === "." ? "." : `./${tree}`} -name '*.tgz' -exec sh -c 's=0; for f ${PUBLISH_EACH}' sh {} +`,
	};
};

// The command's `./` stays: npm reads a bare `react@18.3.1.tgz` as a package name, not as a file.
const flatSection = (packageCount: number, prefix: string): ImportGuideSection => ({
	contents: `${packageCount} package tarball(s), side by side in this one directory:

    <name>@<version>.tgz
    @<scope>-<name>@<version>.tgz`,
	instructions: `## Publishing into a registry

\`npm publish\` reads each package's name and version from the \`package.json\`
inside its tarball, so neither the file names nor the order matter:

    (s=0; for f in ./${prefix}*.tgz; ${PUBLISH_EACH})

For a tree that uploads into Artifactory as it stands, use --layout dir instead.`,
});
