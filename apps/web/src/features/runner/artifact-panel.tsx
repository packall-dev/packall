/**
 * What the run produced, and the things you can do with it.
 *
 * A character grid cannot hold a download button, so the artifacts get a panel
 * of their own beside the terminal — which is honest rather than a compromise,
 * since saving a file is not a terminal affordance in the first place.
 *
 * Every control here runs a command. Downloads use `download <path>…`, with
 * `--zip <name>` for a named bulk download and for a folder, rename uses
 * `mv <from> <to>`, and delete uses `rm <path>…`. They are typed into the
 * terminal where you can see them, because a button that quietly did its own
 * thing would be a second implementation of something the shell already does —
 * and the panel would then be able to disagree with `ls`. Running the command
 * means it cannot: the list is checked against the filesystem afterwards, so it
 * is right whether you pressed a button or typed it. That symmetry is also why
 * the tree can offer renaming at all — `mv` was always there.
 *
 * It lists only what a `packall` run wrote. A file you made yourself is not an
 * artifact of anything and is not offered here — `download notes.txt` still
 * works, because that is a different question.
 *
 * **A run can be twenty-eight files long**, which is what `per-spec` means, so
 * past a handful the tree scrolls within itself. Bulk controls share one row:
 * the filter takes three parts and the optional ZIP name takes two.
 */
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
 * How many rows are shown before the tree scrolls.
 *
 * Enough that an ordinary run is entirely visible — a handful of specs, or one
 * archive under `--layout single` — and few enough that a `--file package.json`
 * run does not push the terminal off the screen. Rows rather than pixels
 * because the tree measures its own row height from its density — and rows are
 * what a person is counting when they decide whether the list is too long,
 * which is not the same as artifacts: the directories between them are rows
 * too.
 */
const VISIBLE_ROWS = 10;

type Props = {
	store: ArtifactStore;
	/** Runs `download [--zip <name>] <path>…`, which is also how you would do it by hand. */
	onDownloadAll: (artifacts: ReadonlyArray<Artifact>, archiveName: string) => void;
	/** Runs `download`, `mv` or `rm` over one row of the tree — a file or a folder. */
	onNodeDownload: (node: ArtifactNode) => void;
	onNodeRename: (node: ArtifactNode, to: string) => void;
	/**
	 * Deleting a row, which needs the rest of the tree to compose.
	 *
	 * The root row means "everything under here", and only the paths the tree
	 * is showing say what that is — so they travel with the node rather than
	 * being looked up again from the store, where the filter would be gone.
	 */
	onNodeDelete: (node: ArtifactNode, shown: ReadonlyArray<string>) => void;
	/**
	 * Clears the list. The files go, and the list follows because they did.
	 *
	 * `isFiltered` because the two cases are different commands: everything can
	 * go as the handful of folders it lives in, and a filtered subset has to be
	 * named file by file — the button says "the 3 shown", so it removes three.
	 */
	onDelete: (artifacts: ReadonlyArray<Artifact>, isFiltered: boolean) => void;
};

export function ArtifactPanel(props: Props) {
	const { store, onDownloadAll, onNodeDownload, onNodeRename, onNodeDelete, onDelete } = props;

	const artifacts = useSyncExternalStore(store.subscribe, store.list, store.list);
	const [query, setQuery] = useState("");
	const [archiveName, setArchiveName] = useState("");

	const shown = useMemo(() => matching(artifacts, query), [artifacts, query]);

	// What the tree is built from. Memoised on `shown` rather than assembled in
	// the JSX, because a new array every render is a tree rebuilt every render
	// — and a rebuilt tree forgets which folders you had collapsed.
	const files = useMemo(
		() =>
			shown.map((artifact) => ({
				path: relativeToHome(artifact.path),
				bytes: artifact.bytes,
			})),
		[shown],
	);

	const isFiltered = shown.length !== artifacts.length;

	// Empty is a state this shows rather than one it disappears for. The column
	// is a fixed set of regions — packages, command, flags, artifacts, actions —
	// and a region that comes and goes moves everything under it at the moment a
	// run finishes, which is the moment somebody is reading it.
	const isEmpty = artifacts.length === 0;

	// Each button's name and its tooltip are the same words, because an icon with
	// none on it has to say what it does somewhere. `Download all` is what the
	// actions bar called this until it moved up here to sit with the artifacts.
	const downloadAll =
		archiveName.trim().length > 0
			? `Download ${isFiltered ? "shown" : "all"} as ${archiveName.trim()}`
			: isFiltered
				? `Download the ${String(shown.length)} shown`
				: "Download all";
	const clearAll = isFiltered ? `Clear the ${String(shown.length)} shown` : "Clear all";

	return (
		<section>
			{/*
			 * The same label every other region in the rail wears, rather than a
			 * bar across the top of a box of its own. The count and the actions
			 * ride the rule — that is what `trailing` is for — so this reads as
			 * one more section of the column instead of a table dropped into it.
			 *
			 * Both act on what is *shown*, which is the list you are looking at.
			 * Filtering to three of twenty-eight and then acting on all
			 * twenty-eight would be a button doing something other than what the
			 * screen said it would — and for `clear` that is twenty-five files
			 * nobody asked about.
			 */}
			<SectionLabel
				icon={Archive}
				trailing={
					<>
						{/*
						 * The bare number, because the word beside it says what is
						 * being counted and `58 produced` then spends a third of the
						 * rule saying it again. `12 of 58` keeps its words: that one
						 * is two numbers, and two numbers side by side need to say
						 * which is which.
						 */}
						<span className={"mr-2 font-mono text-xs text-terminal-dim"}>
							{isFiltered
								? `${String(shown.length)} of ${String(artifacts.length)}`
								: String(artifacts.length)}
						</span>
						{/*
						 * The pair every row's menu carries, over all the rows at
						 * once. Icons rather than `download all` and `clear`,
						 * because the rule is twenty rem wide with a count already
						 * sitting on it — one worded button fits beside that, two do
						 * not.
						 *
						 * Download appears at two artifacts. Below that the row's own
						 * menu is already the whole list, and a second button for
						 * "all" of one thing is the same button twice.
						 */}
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

			{/*
			 * Two different nothings, and they need different sentences. Nothing
			 * has run yet, or the filter matched none of what did — telling
			 * somebody their search found nothing when they have not searched is
			 * how an empty state reads as a fault.
			 */}
			{shown.length !== 0 ? null : (
				<p className={"mt-3 text-sm text-pretty text-terminal-dim"}>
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
 * Matches on the path as the row shows it, which is not the same as the path.
 *
 * Matching the real one looks more thorough and is worse: every artifact under
 * home begins `/home/user/`, so `use`, `home` and `user` each match all of
 * them — a filter that appears not to work, on text that is not on the screen.
 * What you can see is what you can search, and a path outside home is shown in
 * full, so nothing becomes unfindable by this.
 *
 * The whole path rather than the row's own name, even though the tree now shows
 * the two separately: `react` is a directory in the tree and a substring of
 * every file under it, and a filter that dropped the parents would answer
 * `react` with nothing at all.
 *
 * Case-insensitive: these are file names, and nobody hunting for one is
 * thinking about case.
 */
const matching = (artifacts: ReadonlyArray<Artifact>, query: string): ReadonlyArray<Artifact> => {
	const needle = query.trim().toLowerCase();
	if (needle.length === 0) return artifacts;

	return artifacts.filter((artifact) =>
		relativeToHome(artifact.path).toLowerCase().includes(needle),
	);
};
