/**
 * What the run produced, and the two things you can do with it.
 *
 * A character grid cannot hold a download button, so the artifacts get a panel
 * of their own beside the terminal — which is honest rather than a compromise,
 * since saving a file is not a terminal affordance in the first place.
 *
 * Both buttons run commands. Downloads use `download <path>…`, with
 * `--zip <name>` for a named bulk download, and delete uses `rm <path>…`.
 * They are typed into the terminal where you can see them, because a button
 * that quietly did its own thing would be a second implementation of something
 * the shell already does — and the panel would then be able to disagree with
 * `ls`. Running the command means it cannot: the list is checked against the
 * filesystem afterwards, so it is right whether you pressed a button or typed
 * it.
 *
 * It lists only what a `packall` run wrote. A file you made yourself is not an
 * artifact of anything and is not offered here — `download notes.txt` still
 * works, because that is a different question.
 *
 * **A run can be twenty-eight files long**, which is what `per-spec` means, so
 * past a handful the list scrolls. Bulk controls share one row: paths take
 * three parts and the optional ZIP name takes two.
 */
import { Archive, Download, Trash2 } from "lucide-react";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";

import { bytes as formatBytes } from "@packall/cli";
import { shortenHome } from "@/lib/browser";
import { Button } from "@/ui/components/button";
import { Input } from "@/ui/components/input";
import { SectionLabel } from "./chrome";
import type { Artifact, ArtifactStore } from "./shell/artifacts";

/**
 * How many rows are shown before the list scrolls.
 *
 * Enough that an ordinary run is entirely visible — a handful of specs, or one
 * archive under `--layout single` — and few enough that a `--file package.json`
 * run does not push the terminal off the screen. It is a count rather than a
 * height so that the rows decide how tall they are.
 */
const VISIBLE_ROWS = 7;

type Props = {
	store: ArtifactStore;
	/** Runs `download <path>…`, which is also how you would do it without the button. */
	onDownload: (artifacts: ReadonlyArray<Artifact>) => void;
	onDownloadAll: (artifacts: ReadonlyArray<Artifact>, archiveName: string) => void;
	/** Runs `rm <path>…`. The files go, and the list follows because they did. */
	onDelete: (artifacts: ReadonlyArray<Artifact>) => void;
};

export function ArtifactPanel(props: Props) {
	const { store, onDownload, onDownloadAll, onDelete } = props;

	const artifacts = useSyncExternalStore(store.subscribe, store.list, store.list);
	const [query, setQuery] = useState("");
	const [archiveName, setArchiveName] = useState("");
	const { ref, rowHeight } = useRowHeight();

	const shown = useMemo(() => matching(artifacts, query), [artifacts, query]);

	const isOverflowing = artifacts.length > VISIBLE_ROWS;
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
						 * The pair every row wears, over all the rows at once. Icons
						 * rather than `download all` and `clear`, because the rule is
						 * twenty rem wide with a count already sitting on it — one
						 * worded button fits beside that, two do not.
						 *
						 * Download appears at two artifacts. Below that the row's own
						 * button is already the whole list, and a second button for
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
								onClick={() => onDelete(shown)}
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
				<ul
					ref={ref}
					className={`mt-3 rounded-lg border border-terminal-line ${
						isOverflowing ? "overflow-y-auto" : ""
					}`}
					style={
						isOverflowing && rowHeight !== undefined
							? { maxHeight: rowHeight * VISIBLE_ROWS }
							: undefined
					}
				>
					{shown.map((artifact) => (
						/*
						 * One row, one line. It used to wrap, and in a rail this
						 * width that meant the delete button sat on a line of its
						 * own under a path — a control detached from the thing it
						 * deletes. So nothing wraps: the path takes the space that
						 * is left and is cut with an ellipsis when there is not
						 * enough, and `min-w-0` is what lets it be cut at all,
						 * since a flex item will not shrink below its content
						 * without it. The full path stays reachable in the title
						 * and in both buttons' labels.
						 */
						<li
							key={artifact.path}
							className={
								"flex items-center gap-2 border-b border-terminal-line px-3 py-2 last:border-b-0"
							}
						>
							<code
								className={"min-w-0 flex-1 truncate text-sm"}
								title={shortenHome(artifact.path)}
							>
								{shortenHome(artifact.path)}
							</code>
							<span className={"shrink-0 text-xs text-terminal-dim"}>
								{formatBytes(artifact.bytes)}
							</span>
							{/*
							 * Icon-only, so both carry the name of the file they act
							 * on — a row of unlabelled buttons is unusable to a screen
							 * reader, and "download" twelve times over is unreadable
							 * to everyone else.
							 */}
							<Button
								aria-label={`Download ${artifact.path}`}
								className={"shrink-0"}
								size={"icon-sm"}
								title={`Download ${artifact.path}`}
								variant={"outline"}
								onClick={() => onDownload([artifact])}
							>
								<Download />
							</Button>
							<Button
								aria-label={`Delete ${artifact.path}`}
								className={"shrink-0"}
								size={"icon-sm"}
								title={`Delete ${artifact.path}`}
								variant={"ghost"}
								onClick={() => onDelete([artifact])}
							>
								<Trash2 />
							</Button>
						</li>
					))}
				</ul>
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
 * Case-insensitive: these are file names, and nobody hunting for one is
 * thinking about case.
 */
const matching = (artifacts: ReadonlyArray<Artifact>, query: string): ReadonlyArray<Artifact> => {
	const needle = query.trim().toLowerCase();
	if (needle.length === 0) return artifacts;

	return artifacts.filter((artifact) =>
		shortenHome(artifact.path).toLowerCase().includes(needle),
	);
};

/**
 * How tall one row is, so that seven of them can be.
 *
 * Measured rather than declared, for the same reason the terminal measures its
 * own rows: a row's height moves with the font, the browser's zoom and — here —
 * with the width, since a narrow screen wraps the buttons onto a second line.
 * A constant that fits today stops fitting the moment somebody presses Ctrl-+,
 * and the failure is a list that shows six and a half rows or nine.
 *
 * The first row is the sample. Rows differ only when one of them wraps, which
 * is a function of width, and the observer is watching the width.
 *
 * **A callback ref rather than an effect**, and that is the whole of why this
 * works: the panel renders nothing at all until the first artifact exists, so
 * an effect on mount finds `ref.current` empty and — with no dependency that
 * ever changes — never looks again. A callback ref runs when the node attaches,
 * which is the moment there is something to measure. Its cleanup is React 19's.
 */
const useRowHeight = () => {
	const [rowHeight, setRowHeight] = useState<number | undefined>(undefined);

	const ref = useCallback((list: HTMLUListElement | null) => {
		if (list === null) return;

		const measure = () => {
			const height = list.querySelector("li")?.getBoundingClientRect().height;
			// Setting the same number is a no-op in React, so this cannot loop
			// with the observer that triggered it.
			if (height !== undefined && height > 0) setRowHeight(height);
		};

		measure();

		const observer = new ResizeObserver(measure);
		observer.observe(list);

		return () => observer.disconnect();
	}, []);

	return { ref, rowHeight };
};
