/**
 * The artifact panel, wired to the workspace.
 *
 * Both buttons run commands rather than calling into the filesystem directly —
 * `download [--zip <name>] <path>…` and `rm <path>…`, typed into the terminal
 * where you can see them — which is why this needs the workspace and the panel
 * itself does not. See `artifact-panel.tsx` for why that indirection is the
 * honest way round.
 */

import { quoteArgument } from "@packall/cli";
import { ArtifactPanel } from "./artifact-panel";
import type { Artifact } from "./shell/artifacts";
import { DOWNLOAD } from "./shell/commands";
import { useWorkspace } from "./workspace";

export function Artifacts() {
	const { artifacts, submit } = useWorkspace();

	return (
		<ArtifactPanel
			store={artifacts}
			onDelete={(chosen) => submit(commandOver("rm", chosen))}
			onDownload={(chosen) => submit(commandOver(DOWNLOAD, chosen))}
			onDownloadAll={(chosen, archiveName) =>
				submit(downloadCommandOver(chosen, archiveName))
			}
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

	const paths = new Set(
		artifacts.flatMap((artifact) => [artifact.path, ...artifact.summaryPaths]),
	);
	return [DOWNLOAD, "--zip", quoteArgument(name), ...[...paths].map(quoteArgument)].join(" ");
};
