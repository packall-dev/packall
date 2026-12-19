import { describe, expect, it } from "vitest";

import { importGuide, Layout } from "@packall/core";
import { NpmEcosystem } from "../src/ecosystem.js";

const npm = new NpmEcosystem();

/** The whole guide a bundle holding only npm packages ships with. */
const guideFor = (layout: Layout, packageCount: number): string =>
	importGuide({
		sections: [npm.importGuide(layout, packageCount)],
		createdAt: "2026-01-02T03:04:05.000Z",
		toolVersion: "1.2.3",
	});

const treeGuide = `# Importing this bundle

3 package tarball(s), laid out exactly as an npm registry serves them:

    <package-name>/-/<file>.tgz
    @<scope>/<name>/-/<file>.tgz

Created 2026-01-02T03:04:05.000Z by packall 1.2.3.
See bundle-manifest.json for the full list with checksums.

## JFrog Artifactory

Unpack, then upload the tree into a **local npm** repository. The layout already
matches what Artifactory expects, so no path rewriting is needed:

    tar -xzf <this-bundle>.tgz -C ./bundle
    jf rt upload "bundle/(**)" "<npm-local-repo>/{1}" --flat=false

## Verdaccio / Nexus / any npm registry

Publish each tarball individually:

    find ./bundle -name '*.tgz' -exec sh -c 's=0; for f do npm publish --tag bundled --no-provenance --registry <url> "$f" || s=1; done; exit $s' sh {} +

## Verifying before import

    node -e "const m=require('./bundle/bundle-manifest.json');console.log(m.packages.length+' packages')"

Every entry in bundle-manifest.json carries the integrity string the source registry
advertised, and each tarball was checked against it at download time.
`;

const flatGuide = `# Importing this bundle

3 package tarball(s), side by side in this one directory:

    <name>@<version>.tgz
    @<scope>-<name>@<version>.tgz

Created 2026-01-02T03:04:05.000Z by packall 1.2.3.
See bundle-manifest.json for the full list with checksums.

## Publishing into a registry

\`npm publish\` reads each package's name and version from the \`package.json\`
inside its tarball, so neither the file names nor the order matter:

    (s=0; for f in ./*.tgz; do npm publish --tag bundled --no-provenance --registry <url> "$f" || s=1; done; exit $s)

For a tree that uploads into Artifactory as it stands, use --layout dir instead.

## Verifying before import

    node -e "const m=require('./bundle-manifest.json');console.log(m.packages.length+' packages')"

Every entry in bundle-manifest.json carries the integrity string the source registry
advertised, and each tarball was checked against it at download time.
`;

describe("NpmEcosystem.importGuide", () => {
	it.each([Layout.PerSpec, Layout.Single, Layout.Dir])(
		"describes the registry tree under %s",
		(layout) => {
			expect(guideFor(layout, 3)).toBe(treeGuide);
		},
	);

	it("describes the flat directory, not the registry tree, under flat", () => {
		expect(guideFor(Layout.Flat, 3)).toBe(flatGuide);
	});

	/** The tree guide's instructions, with its commands against `bundle/npm`. */
	const nestedTree = treeGuide
		.slice(treeGuide.indexOf("## JFrog Artifactory"))
		.replace('"bundle/(**)"', '"bundle/npm/(**)"')
		.replace("find ./bundle ", "find ./bundle/npm ")
		.trimEnd();

	it.each([Layout.PerSpec, Layout.Single])(
		"makes ./bundle, unpacks into it and writes the tree's commands against the directory the bundle keeps npm's tarballs in, under %s",
		(layout) => {
			expect(npm.importGuide(layout, 3, "npm").instructions).toBe(
				nestedTree.replace(
					"    tar -xzf <this-bundle>.tgz -C ./bundle\n",
					"    mkdir bundle\n    tar -xzf <this-bundle>.tgz -C ./bundle\n",
				),
			);
		},
	);

	it("uploads the nested tree a dir bundle already holds, with nothing to unpack", () => {
		expect(npm.importGuide(Layout.Dir, 3, "npm").instructions).toBe(
			nestedTree
				.replace("Unpack, then upload", "Upload")
				.replace("    tar -xzf <this-bundle>.tgz -C ./bundle\n", ""),
		);
	});

	it("writes the flat directory's commands against the directory the bundle keeps npm's tarballs in", () => {
		expect(npm.importGuide(Layout.Flat, 3, "npm").instructions).toContain(
			'(s=0; for f in ./npm/*.tgz; do npm publish --tag bundled --no-provenance --registry <url> "$f" || s=1; done; exit $s)',
		);
	});
});
