import type { ImportGuideSection } from "@packall/core";
import { Layout, MANIFEST_FILE } from "@packall/core";
import { SIMPLE_DIRECTORY } from "./simple-index.js";

const VERIFYING = `## Verifying before import

Every entry in ${MANIFEST_FILE} carries the sha256 the index published for its
file, and each file was checked against it at download time.`;

/**
 * PyPI's part of the import guide written into each bundle.
 *
 * pip reads a wheel's name to decide where it installs, so every file keeps
 * the name the index served it under. `flat` installs with one
 * `--find-links`; every other layout holds a PEP 503 index, which pip reads
 * with `--index-url`. `directory` is where the bundle keeps the files, when
 * not at its root.
 */
export const importGuideSection = (
	layout: Layout,
	packageCount: number,
	directory?: string,
): ImportGuideSection => {
	const root = directory === undefined ? "bundle" : `bundle/${directory}`;
	return layout === Layout.Flat
		? flatSection(packageCount, root)
		: indexSection(packageCount, root, layout !== Layout.Dir);
};

const flatSection = (packageCount: number, root: string): ImportGuideSection => ({
	contents: `${packageCount} PyPI package(s), each file under the name the index served it as,
side by side in this one directory:

    <name>-<version>-<python>-<abi>-<platform>.whl
    <name>-<version>.tar.gz`,
	instructions: `## pip

Install from this directory, with no index:

    pip install --no-index --find-links ./${root} <package>

${VERIFYING}`,
});

const indexSection = (
	packageCount: number,
	root: string,
	archived: boolean,
): ImportGuideSection => ({
	contents: `${packageCount} PyPI package(s) in a PEP 503 index, each file under the name the index
served it as, beside its project's page:

    ${SIMPLE_DIRECTORY}/index.html
    ${SIMPLE_DIRECTORY}/<normalized-name>/index.html
    ${SIMPLE_DIRECTORY}/<normalized-name>/<file>`,
	instructions: `## pip

${archived ? "Unpack, then install" : "Install"} from the index. pip reads it from a file URL, which takes an
absolute path:

${archived ? "    tar -xzf <this-bundle>.tgz -C ./bundle\n" : ""}    pip install --index-url file:///<absolute-path>/${root}/${SIMPLE_DIRECTORY}/ <package>

Every link in the index is relative, so it also works from any web server:

    python -m http.server --directory ./${root} 8000
    pip install --index-url http://<host>:8000/${SIMPLE_DIRECTORY}/ <package>

${VERIFYING}`,
});
