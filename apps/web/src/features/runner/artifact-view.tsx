import { quoteArgument } from "@packall/host/cli";
import { relativeToHome, resolveFromHome } from "@/lib/browser";
import { ArtifactPanel } from "./artifact-panel";
import type { ArtifactNode } from "./artifact-tree";
import { childrenOf, clearTargets, isRoot } from "./artifact-tree";
import type { Artifact } from "./shell/artifacts";
import { DOWNLOAD } from "./shell/commands";
import { useWorkspace } from "./workspace";

export function Artifacts() {
	const { artifacts, submit } = useWorkspace();

	return (
		<ArtifactPanel
			store={artifacts}
			onDelete={(chosen, isFiltered) => submit(clearCommandFor(chosen, isFiltered))}
			onDownloadAll={(chosen, archiveName) =>
				submit(downloadCommandOver(chosen, archiveName))
			}
			onNodeDelete={(node, shown) => submit(removeCommandFor(node, shown))}
			onNodeDownload={(node) => submit(downloadCommandFor(node))}
			onNodeRename={(node, to) => submit(renameCommandFor(node, to))}
		/>
	);
}

const commandOver = (command: string, artifacts: ReadonlyArray<Artifact>): string =>
	[command, ...artifacts.map((artifact) => quoteArgument(artifact.path))].join(" ");

export const downloadCommandOver = (
	artifacts: ReadonlyArray<Artifact>,
	archiveName: string,
): string => {
	const name = archiveName.trim();
	if (name.length === 0) return commandOver(DOWNLOAD, artifacts);

	return [
		DOWNLOAD,
		"--zip",
		quoteArgument(name),
		...artifacts.map((artifact) => quoteArgument(artifact.path)),
	].join(" ");
};

/**
 * A file downloads as itself, and a folder as one ZIP named after it, because a browser saves only
 * files.
 */
export const downloadCommandFor = (node: ArtifactNode): string => {
	const path = quoteArgument(resolveFromHome(node.path));

	return node.isFolder
		? [DOWNLOAD, "--zip", quoteArgument(node.name), path].join(" ")
		: `${DOWNLOAD} ${path}`;
};

/**
 * Removes the top-level entries recursively, `rm -r bundles notes.tgz`. Under a filter it names the
 * files one by one, because removing a folder would take files the filter hides.
 */
export const clearCommandFor = (
	artifacts: ReadonlyArray<Artifact>,
	isFiltered: boolean,
): string => {
	if (isFiltered) return commandOver("rm", artifacts);

	const shown = artifacts.map((artifact) => relativeToHome(artifact.path));
	const entries = clearTargets(shown).map((path) => quoteArgument(resolveFromHome(path)));

	return ["rm", "-r", ...entries].join(" ");
};

/**
 * A folder goes as `rm -r bundles`. At a root it removes only the entries shown in it, because `rm
 * -r /tmp` or `rm -r ~` would remove more than the runs wrote.
 */
export const removeCommandFor = (node: ArtifactNode, shown: ReadonlyArray<string>): string => {
	if (!node.isFolder) return `rm ${quoteArgument(resolveFromHome(node.path))}`;

	const targets = isRoot(node) ? childrenOf(node, shown) : [node.path];

	return ["rm", "-r", ...targets.map((path) => quoteArgument(resolveFromHome(path)))].join(" ");
};

/** Renames with `mv`. The tree passes the destination as a whole path. */
export const renameCommandFor = (node: ArtifactNode, to: string): string =>
	`mv ${quoteArgument(resolveFromHome(node.path))} ${quoteArgument(resolveFromHome(to))}`;
