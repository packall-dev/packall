import { Archive, Download, Trash2 } from "lucide-react";

import { useMemo, useState, useSyncExternalStore } from "react";

import { relativeToHome } from "@/lib/browser";
import { Button } from "@/ui/components/button";
import { Input } from "@/ui/components/input";
import type { ArtifactNode } from "./artifact-tree";
import { ArtifactTree } from "./artifact-tree";
import { SectionLabel } from "./chrome";
import type { Artifact, ArtifactStore } from "./shell/artifacts";

/**
 * How many rows are shown before the tree scrolls: enough for an ordinary run, and few enough that
 * a `--file package.json` run leaves the terminal on screen. Directories count as rows.
 */
const VISIBLE_ROWS = 10;

type Props = {
	store: ArtifactStore;
	/** Runs `download [--zip <name>] <path>…`. */
	onDownloadAll: (artifacts: ReadonlyArray<Artifact>, archiveName: string) => void;
	/** Runs `download`, `mv` or `rm` over one row of the tree. */
	onNodeDownload: (node: ArtifactNode) => void;
	onNodeRename: (node: ArtifactNode, to: string) => void;
	/**
	 * `shown` holds the paths the tree is showing, because deleting the root row means everything
	 * shown and the store does not know the filter.
	 */
	onNodeDelete: (node: ArtifactNode, shown: ReadonlyArray<string>) => void;
	/** A filtered list is removed file by file, and an unfiltered one by its top-level folders. */
	onDelete: (artifacts: ReadonlyArray<Artifact>, isFiltered: boolean) => void;
};

export function ArtifactPanel(props: Props) {
	const { store, onDownloadAll, onNodeDownload, onNodeRename, onNodeDelete, onDelete } = props;

	const artifacts = useSyncExternalStore(store.subscribe, store.list, store.list);
	const [query, setQuery] = useState("");
	const [archiveName, setArchiveName] = useState("");

	const shown = useMemo(() => matching(artifacts, query), [artifacts, query]);

	// Memoised because a new array rebuilds the tree, which forgets which folders are collapsed.
	const files = useMemo(
		() =>
			shown.map((artifact) => ({
				path: relativeToHome(artifact.path),
				bytes: artifact.bytes,
			})),
		[shown],
	);

	const isFiltered = shown.length !== artifacts.length;

	// The region stays when it is empty, so nothing under it moves when a run finishes.
	const isEmpty = artifacts.length === 0;

	// Also the button's tooltip.
	const downloadAll =
		archiveName.trim().length > 0
			? `Download ${isFiltered ? "shown" : "all"} as ${archiveName.trim()}`
			: isFiltered
				? `Download the ${String(shown.length)} shown`
				: "Download all";
	const clearAll = isFiltered ? `Clear the ${String(shown.length)} shown` : "Clear all";

	return (
		<section>
			{/* The count and the actions cover what is shown, so a filtered list never clears
			    files it does not show. */}
			<SectionLabel
				icon={Archive}
				trailing={
					<>
						{/* `12 of 58` keeps its words, because two numbers need to say which is
						    which. */}
						<span className={"mr-2 font-mono text-xs text-terminal-dim last:mr-0"}>
							{isFiltered
								? `${String(shown.length)} of ${String(artifacts.length)}`
								: String(artifacts.length)}
						</span>
						{/* Icons, because the rule has no room for two worded buttons. Below
						    two artifacts the row's own menu already does this. */}
						{shown.length < 2 ? null : (
							<Button
								aria-label={downloadAll}
								size={"icon-sm"}
								title={downloadAll}
								variant={"outline"}
								onClick={() => onDownloadAll(shown, archiveName)}
							>
								<Download />
							</Button>
						)}
						{shown.length === 0 ? null : (
							<Button
								aria-label={clearAll}
								size={"icon-sm"}
								title={clearAll}
								variant={"ghost"}
								onClick={() => onDelete(shown, isFiltered)}
							>
								<Trash2 />
							</Button>
						)}
					</>
				}
			>
				Artifacts
			</SectionLabel>

			{artifacts.length < 2 ? null : (
				<div className={"mt-3 grid grid-cols-[3fr_2fr] gap-2"}>
					<Input
						aria-label={"Filter artifacts by path"}
						className={"h-8"}
						placeholder={"filter by path"}
						type={"search"}
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
					<Input
						aria-label={"ZIP file name"}
						className={"h-8"}
						placeholder={"zip name (optional)"}
						value={archiveName}
						onChange={(event) => setArchiveName(event.target.value)}
					/>
				</div>
			)}

			{/* Nothing has run yet, or the filter matched nothing. */}
			{shown.length !== 0 ? null : (
				<p className={"mt-3 text-xs text-pretty text-terminal-dim"}>
					{isEmpty
						? "Nothing yet. A run writes its tarballs here, and they stay in this tab."
						: `No artifact path contains "${query}".`}
				</p>
			)}

			{shown.length === 0 ? null : (
				<ArtifactTree
					files={files}
					maxRows={VISIBLE_ROWS}
					onDownload={onNodeDownload}
					onRename={onNodeRename}
					onDelete={(node) =>
						onNodeDelete(
							node,
							files.map((file) => file.path),
						)
					}
				/>
			)}
		</section>
	);
}

/**
 * Matches the path as the row shows it, ignoring case. The real path of every artifact begins
 * `/home/user/`, so `use` or `home` would match them all. The whole path is matched, not only the
 * name, so `react` still finds the files in a `react` directory.
 */
const matching = (artifacts: ReadonlyArray<Artifact>, query: string): ReadonlyArray<Artifact> => {
	const needle = query.trim().toLowerCase();
	if (needle.length === 0) return artifacts;

	return artifacts.filter((artifact) =>
		relativeToHome(artifact.path).toLowerCase().includes(needle),
	);
};
