import type { ImportGuideSection } from "@packall/core";
import { Layout, MANIFEST_FILE } from "@packall/core";

const VERIFYING = `## Verifying before import

Every entry in ${MANIFEST_FILE} carries the sha256 the index published for its
file, and each file was checked against it at download time.`;

/**
 * PyPI's part of the import guide written into each bundle.
 *
 * pip reads a wheel's name to decide where it installs, so every file keeps
 * the name the index served it under. `flat` installs with one
 * `--find-links`; a tree holds one directory per project, which pip reads one
 * `--find-links` at a time.
 */
export const importGuideSection = (layout: Layout, packageCount: number): ImportGuideSection =>
	layout === Layout.Flat ? flatSection(packageCount) : treeSection(packageCount);

const flatSection = (packageCount: number): ImportGuideSection => ({
	contents: `${packageCount} PyPI package(s), each file under the name the index served it as,
side by side in this one directory:

    <name>-<version>-<python>-<abi>-<platform>.whl
    <name>-<version>.tar.gz`,
	instructions: `## pip

Install from this directory, with no index:

    pip install --no-index --find-links ./bundle <package>

${VERIFYING}`,
});

const treeSection = (packageCount: number): ImportGuideSection => ({
	contents: `${packageCount} PyPI package(s), one directory for each, holding every file under
the name the index served it as:

    <normalized-name>/<file>`,
	instructions: `## pip

pip reads the files of one directory for each --find-links, so pass one for
each package directory:

    pip install --no-index --find-links ./bundle/<normalized-name> <package>

With --layout flat, every file sits in one directory and one --find-links
reads them all.

${VERIFYING}`,
});
