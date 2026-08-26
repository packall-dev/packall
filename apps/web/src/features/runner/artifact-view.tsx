/**
 * The artifact panel, wired to the workspace.
 *
 * Every control runs a command rather than calling into the filesystem
 * directly — `download [--zip <name>] <path>…`, `mv <from> <to>` and
 * `rm [-r] <path>…`, typed into the terminal where you can see them — which is
 * why this needs the workspace and the panel itself does not. See
 * `artifact-panel.tsx` for why that indirection is the honest way round.
 *
 * **This is where a row becomes a path.** The tree shows what `shortenHome`
 * wrote, so `~` has to be turned back into `/home/user` before the text reaches
 * a shell that will be given it quoted — and quoting is exactly what stops the
 * shell expanding a tilde itself. One conversion, at one edge; everything above
 * this file speaks in what is on the screen, and everything below it in paths.
 */

import { quoteArgument } from "@packall/cli";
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

/**
 * A command over some artifacts, quoted for the shell that will parse it.
 *
 * One command taking several paths rather than several commands, because that
 * is what the shell already does and it is what somebody would type.
 */
export const commandOver = (command: string, artifacts: ReadonlyArray<Artifact>): string =>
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
 * One row of the tree, downloaded.
 *
 * A file leaves as itself. **A folder leaves as one ZIP named after it**, which
 * is the only thing a browser can be handed: it saves files, and a folder is
 * not one. Naming the archive for the folder rather than asking is what makes
 * this a single click — and `download --zip bundles ~/bundles` is a line
 * somebody can read afterwards and type again.
 *
 * Exported for its own test: the shape of the command is the contract between
 * this panel and the shell, and it is worth pinning without a browser.
 */
export const downloadCommandFor = (node: ArtifactNode): string => {
	const path = quoteArgument(resolveFromHome(node.path));

	return node.isFolder
		? [DOWNLOAD, "--zip", quoteArgument(node.name), path].join(" ")
		: `${DOWNLOAD} ${path}`;
};

/**
 * The list, cleared.
 *
 * The same command the tree's own folder rows compose to, over everything at
 * once: the top-level entries, taken recursively. That is one short line — `rm
 * -r bundles notes.tgz` — rather than a `rm` carrying fifty-seven paths, and it
 * is what somebody would have typed.
 *
 * **Except under a filter, where the files are named one by one.** The button
 * says "Clear the 3 shown" and has to remove three; `rm -r bundles` would
 * remove the fifty-four it is not offering to. Brevity is worth having when the
 * two answers agree and worth nothing when they do not.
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
 * One row of the tree, deleted.
 *
 * **A folder goes as a folder.** `rm -r bundles` is the command somebody would
 * type, and it stays one line however many tarballs are under it — where naming
 * them individually is a `rm` with fifty arguments on it, which is a worse
 * thing to read in the terminal and a worse thing to have typed.
 *
 * **Except at a root, which is not a folder anybody meant.** The tree draws
 * paths as you would type them from the prompt, so home is not a row at all —
 * but `--out /tmp/bundles` still hangs off `/tmp`, and deleting that row has to
 * mean the things *in* it. `rm -r /tmp` is a directory this page does not own;
 * `rm -r ~` was the same mistake, and took the attached files, the manifest the
 * shell boots with and the home directory with it. Either is still a line
 * anybody can type at the prompt beside the panel, which is a different thing
 * from a button meaning it.
 *
 * `-r` on the root's entries because some of them are directories and the flag
 * costs nothing on the ones that are not.
 *
 * Exported for its own test: this is the one thing the panel does that cannot
 * be taken back.
 */
export const removeCommandFor = (node: ArtifactNode, shown: ReadonlyArray<string>): string => {
	if (!node.isFolder) return `rm ${quoteArgument(resolveFromHome(node.path))}`;

	const targets = isRoot(node) ? childrenOf(node, shown) : [node.path];

	return ["rm", "-r", ...targets.map((path) => quoteArgument(resolveFromHome(path)))].join(" ");
};

/**
 * One row of the tree, renamed.
 *
 * `mv`, which was in this shell before the tree was, so the button and the
 * prompt are two ways of asking for one thing. The destination arrives from the
 * tree as a whole path rather than a name — the row edits its last segment and
 * the tree rebuilds the rest — so nothing here has to know where the file was.
 */
export const renameCommandFor = (node: ArtifactNode, to: string): string =>
	`mv ${quoteArgument(resolveFromHome(node.path))} ${quoteArgument(resolveFromHome(to))}`;
