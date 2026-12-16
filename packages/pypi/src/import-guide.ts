import type { ImportGuideSection } from "@packall/core";
import { Layout, MANIFEST_FILE, README_FILE } from "@packall/core";
import { SIMPLE_DIRECTORY } from "./simple-index.js";

const VERIFYING = `## Verifying before import

Every entry in ${MANIFEST_FILE} carries the digests the index published for its
file, if any. Unless the bundle was made with --no-verify, each file with a sha256,
sha384, sha512 or sha1 digest was checked against it at download time, and each
file with none of those was reported as unverified.`;

// Ignore pip configuration files and environment settings that can add indexes.
const PIP = "PIP_CONFIG_FILE=/dev/null pip install --isolated";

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
	fileReport?: string,
): ImportGuideSection => {
	const flat = layout === Layout.Flat;
	const fromRoot = fileReport !== undefined && (flat || layout === Layout.Dir);
	const root = [fromRoot ? "" : "bundle", directory].filter(Boolean).join("/");
	const relative = root === "" ? "." : `./${root}`;
	const section = flat
		? flatSection(packageCount, relative)
		: indexSection(packageCount, root, relative, layout !== Layout.Dir);
	const verification =
		fileReport === undefined
			? VERIFYING
			: `## Verifying before import

Check \`files[].verified\` in \`${fromRoot ? "./" : "./bundle/"}${fileReport}\`.
Each entry lists the file's path. A value of true means the file matched a
checksum when the bundle was created. Review unverified files before installing.`;
	const start = fromRoot
		? `Run the PyPI commands from the directory containing \`${README_FILE}\`.\n\n`
		: "";
	return { ...section, instructions: `${start}${section.instructions}\n\n${verification}` };
};

const flatSection = (packageCount: number, root: string): ImportGuideSection => ({
	contents: `${packageCount} PyPI package(s), each file under the name the index served it as,
side by side in this one directory:

    <name>-<version>-<python>-<abi>-<platform>.whl
    <name>-<version>.tar.gz`,
	instructions: `## pip

Install from this directory, with no index:

    pip install --no-index --find-links ${root} <package>`,
});

const indexSection = (
	packageCount: number,
	root: string,
	relative: string,
	archived: boolean,
): ImportGuideSection => ({
	contents: `${packageCount} PyPI package(s) in a PEP 503 index, each file under the name the index
served it as, beside its project's page:

    ${SIMPLE_DIRECTORY}/index.html
    ${SIMPLE_DIRECTORY}/<normalized-name>/index.html
    ${SIMPLE_DIRECTORY}/<normalized-name>/<file>`,
	instructions: `## pip

${archived ? "Unpack, then install" : "Install"} from the index alone. pip reads it from a file URL, which takes an
absolute path. With no configuration file and --isolated, pip asks no other index
it is configured with:

${archived ? "    mkdir bundle\n    tar -xzf <this-bundle>.tgz -C ./bundle\n" : ""}    ${PIP} --index-url file:///<absolute-path>/${root === "" ? "" : `${root}/`}${SIMPLE_DIRECTORY}/ <package>

In PowerShell, run \`$env:PIP_CONFIG_FILE = "nul"\` first, then the command without
\`PIP_CONFIG_FILE=/dev/null\`.

Every link in the index is relative, so it also works from any web server:

    python -m http.server --directory ${relative} 8000
    ${PIP} --index-url http://<host>:8000/${SIMPLE_DIRECTORY}/ <package>`,
});
