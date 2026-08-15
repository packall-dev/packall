/**
 * What the run produced, and the two things you can do with it.
 *
 * A character grid cannot hold a download button, so the artifacts get a panel
 * of their own beside the terminal — which is honest rather than a compromise,
 * since saving a file is not a terminal affordance in the first place.
 *
 * Both buttons run commands. Download is `download <path>…` and delete is
 * `rm <path>…`, typed into the terminal where you can see them, because a
 * button that quietly did its own thing would be a second implementation of
 * something the shell already does — and the panel would then be able to
 * disagree with `ls`. Running the command means it cannot: the list is checked
 * against the filesystem afterwards, so it is right whether you pressed a
 * button or typed it.
 *
 * It lists only what a `packall` run wrote. A file you made yourself is not an
 * artifact of anything and is not offered here — `download notes.txt` still
 * works, because that is a different question.
 *
 * **A run can be twenty-eight files long**, which is what `per-spec` means, so
 * past a handful the list scrolls and gains a filter. Both appear at the same
 * moment — the point where the list stops fitting on the screen is exactly the
 * point where finding one row in it becomes a task — and below it neither is
 * there, because a search box over five things you can already see is furniture.
 */
import { Download, Trash2 } from "lucide-react";

import { useCallback, useMemo, useState, useSyncExternalStore } from "react";

import { bytes as formatBytes } from "@packall/cli";
import { shortenHome } from "@/lib/browser";
import { Button } from "@/ui/components/button";
import { Input } from "@/ui/components/input";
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
	/** Runs `rm <path>…`. The files go, and the list follows because they did. */
	onDelete: (artifacts: ReadonlyArray<Artifact>) => void;
};

export function ArtifactPanel(props: Props) {
	const { store, onDownload, onDelete } = props;

	const artifacts = useSyncExternalStore(store.subscribe, store.list, store.list);
	const [query, setQuery] = useState("");
	const { ref, rowHeight } = useRowHeight();

	const shown = useMemo(() => matching(artifacts, query), [artifacts, query]);

	if (artifacts.length === 0) return null;

	// The two arrive together: the list stops fitting and finding a row in it
	// becomes a task at the same moment.
	const isOverflowing = artifacts.length > VISIBLE_ROWS;
	const isFiltered = shown.length !== artifacts.length;

	return (
		<section className={"rounded border border-terminal-line"}>
			<header
				className={
					"flex flex-wrap items-center justify-between gap-2 border-b border-terminal-line px-3 py-2"
				}
			>
				<h2 className={"text-xs tracking-widest text-terminal-dim uppercase"}>
					{isFiltered
						? `Artifacts (${shown.length} of ${artifacts.length})`
						: `Artifacts (${artifacts.length})`}
				</h2>

				<div className={"flex items-center gap-2"}>
					{!isOverflowing ? null : (
						<Input
							aria-label={"Filter artifacts by path"}
							className={"h-8 w-44"}
							placeholder={"filter by path"}
							type={"search"}
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
					)}
					{/*
					 * Both act on what is *shown*, which is the list you are
					 * looking at. Filtering to three of twenty-eight and then
					 * clearing all twenty-eight would be a button that did
					 * something other than what the screen said it would — and
					 * for `clear` that means deleting twenty-five files nobody
					 * asked about.
					 */}
					{shown.length < 2 ? null : (
						<Button size={"sm"} variant={"outline"} onClick={() => onDownload(shown)}>
							{isFiltered ? "download shown" : "download all"}
						</Button>
					)}
					{shown.length === 0 ? null : (
						<Button
							size={"sm"}
							title={
								isFiltered
									? `Deletes the ${shown.length} artifacts shown below`
									: "Deletes every artifact below"
							}
							variant={"ghost"}
							onClick={() => onDelete(shown)}
						>
							clear
						</Button>
					)}
				</div>
			</header>

			{shown.length !== 0 ? null : (
				<p className={"px-3 py-2 text-sm text-terminal-dim"}>
					{`No artifact path contains "${query}".`}
				</p>
			)}

			<ul
				ref={ref}
				className={isOverflowing ? "overflow-y-auto" : undefined}
				style={
					isOverflowing && rowHeight !== undefined
						? { maxHeight: rowHeight * VISIBLE_ROWS }
						: undefined
				}
			>
				{shown.map((artifact) => (
					<li
						key={artifact.path}
						className={
							"flex flex-wrap items-center gap-2 border-b border-terminal-line px-3 py-2 last:border-b-0"
						}
					>
						<code className={"grow text-sm break-all"}>
							{shortenHome(artifact.path)}
						</code>
						<span className={"text-xs text-terminal-dim"}>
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
							size={"icon-sm"}
							title={`Download ${artifact.path}`}
							variant={"outline"}
							onClick={() => onDownload([artifact])}
						>
							<Download />
						</Button>
						<Button
							aria-label={`Delete ${artifact.path}`}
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
