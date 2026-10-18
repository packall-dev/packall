import type {
	ContextMenuItem,
	ContextMenuOpenContext,
	FileTreeBatchOperation,
	FileTreeRowDecoration,
} from "@pierre/trees";
import type { FileTree as FileTreeModel } from "@pierre/trees";
import { FileTree, useFileTree, useFileTreeSelector } from "@pierre/trees/react";
import { Download, FolderDown, Pencil, Trash2 } from "lucide-react";

import type { CSSProperties, PointerEvent, PropsWithChildren, ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { bytes as formatBytes } from "@packall/cli-core";
import { resolveFromHome, ROOT_MARK, shortenHome } from "@/lib/browser";

/** One thing a row acts on: a file, or a folder with files under it. */
export type ArtifactNode = {
	readonly isFolder: boolean;
	/** The path as the row shows it — `bundles/react`, never with a trailing slash. */
	readonly path: string;
	readonly name: string;
};

/** An artifact as the tree needs it: where it is, and how big it is. */
export type ArtifactFile = {
	readonly path: string;
	readonly bytes: number;
};

type Props = {
	/** Memoised by the caller: this is what the tree is rebuilt from. */
	files: ReadonlyArray<ArtifactFile>;
	/** Rows shown before the tree scrolls within itself. */
	maxRows: number;
	onDelete: (node: ArtifactNode) => void;
	onDownload: (node: ArtifactNode) => void;
	onRename: (node: ArtifactNode, to: string) => void;
};

export function ArtifactTree(props: Props) {
	const { files, maxRows, onDelete, onDownload, onRename } = props;

	/*
	 * The tree is built once and then told what changed.
	 *
	 * It owns expansion, focus, selection and any rename in progress, none of
	 * which survive being reconstructed — and `useFileTree` reads its options
	 * exactly once, at construction, so the two options that are callbacks
	 * would otherwise keep calling the props the panel had on its first render.
	 * The ref is written after every render and read from inside them, which is
	 * the whole of what it is for.
	 */
	const latest = useRef({ files, onRename });
	useEffect(() => {
		latest.current = { files, onRename };
	});

	// The tree is constructed from these and told about every change after, so
	// this is read once — see the effect below.
	const paths = useMemo(() => files.map((file) => file.path), [files]);

	const { model } = useFileTree({
		paths,

		// Open, because a collapsed tree of a run somebody just watched finish
		// is a panel that says nothing. There are rarely more than three levels
		// and the panel caps its own height, so there is nothing to protect.
		initialExpansion: "open",

		// Every directory gets its own row, including the ones with a single
		// child. The package offers to fold `~ › bundles › nested` into one
		// row, which buys back a line of the rail and costs the thing a tree is
		// for: the folded row is not a folder you can act on the way its
		// neighbours are, and `--out bundles/nested` really did make two
		// directories.
		flattenEmptyDirectories: false,

		// A sidebar, not a document: 24px rows against the 30px default. This
		// is one region of a column that also holds the packages, the command
		// and the flags, and all of them have to fit.
		density: "compact",

		icons: {
			set: "standard",
			// Monochrome. The one colour this page spends is the accent, and a
			// column of per-file-type hues beside a green prompt reads as a
			// different application embedded in this one.
			colored: false,
		},

		renaming: {
			canRename: (item) => !isRoot(toNode(item.path, item.isFolder)),
			onRename: (event) =>
				latest.current.onRename(
					toNode(event.sourcePath, event.isFolder),
					event.destinationPath,
				),
		},

		// Right-click *and* a button on the row. Right-click alone is the
		// convention and is invisible; the button is the affordance, so it is
		// on every row rather than only the hovered one. A button that appears
		// under the pointer is found only by somebody already pointing at the
		// row, and a touch screen has no pointer to hover with.
		composition: {
			contextMenu: { enabled: true, triggerMode: "both", buttonVisibility: "always" },
		},

		// A folder stays at the top of the tree while its own contents scroll
		// under it. In a box ten rows tall that is the difference between
		// reading `react-19.2.8.tgz` and knowing which bundle it came out of:
		// the directory that answers it is otherwise the row that scrolled away
		// first.
		stickyFolders: true,

		renderRowDecoration: ({ item }) => decorate(item, latest.current.files),

		unsafeCSS: `${ROW_WIDTH_RULES}${TRIGGER_RULES}`,
	});

	/*
	 * What changed, told to the tree as changes.
	 *
	 * **Not `resetPaths`**, which is the obvious call and rebuilds the store —
	 * taking every folder back to `initialExpansion` with it. So a run that
	 * wrote one new tarball threw open every directory somebody had collapsed,
	 * which is the panel losing a thing you did to it in order to tell you
	 * about a thing it did.
	 *
	 * **Guarded against the model rather than trusted from the diff.** The tree
	 * moves a renamed row itself, before `mv` has run and long before the
	 * artifact list hears about it, so by the time the new path arrives here
	 * the model is already holding it — and `add` on a path it has *throws*.
	 * Asking `getItem` first makes this self-correcting for any drift rather
	 * than only for that one.
	 */
	const previous = useRef(files);
	useEffect(() => {
		const { added, removed, resized } = updatesBetween(previous.current, files);
		previous.current = files;

		const operations: Array<FileTreeBatchOperation> = [];

		for (const path of removed) {
			if (model.getItem(path) !== null)
				operations.push({ type: "remove", path, recursive: true });
		}

		// A file at the same path with a different size — a re-run into the same
		// `--out`. Nothing about the tree changed, so nothing would repaint, and
		// the row would go on reporting the size of a bundle that is gone.
		for (const path of resized) {
			if (model.getItem(path) === null) continue;

			operations.push({ type: "remove", path, recursive: true }, { type: "add", path });
		}

		for (const path of added) {
			if (model.getItem(path) === null) operations.push({ type: "add", path });
		}

		if (operations.length > 0) model.batch(operations);
	}, [files, model]);

	// The tree virtualises, so it takes a height rather than giving one. Asked
	// of the model rather than counted from the paths, because a path list is
	// not its own row count: the directories between the files are rows too,
	// and the number moves when somebody collapses one.
	const rows = useFileTreeSelector(model, (current) => current.getVisibleCount());
	const height = Math.max(1, Math.min(rows, maxRows)) * model.getItemHeight();

	// Set by a press on a row's drawn `⋯` and spent by the click that follows it.
	const pressedDrawing = useRef(false);

	function act(action: Action, item: ContextMenuItem) {
		const node = toNode(item.path, item.kind === "directory");

		if (action === "download") {
			onDownload(node);
			return;
		}

		if (action === "delete") {
			onDelete(node);
			return;
		}

		// Rename is the one that does not finish here: it opens the row's own
		// input, and the model reports the new name through `onRename` above
		// once somebody has typed one.
		model.startRenaming(item.path);
	}

	return (
		// The rows live in a shadow root the page's classes cannot reach, so the
		// tree's colours are CSS variables on `file-tree-container` in `app.css`.
		<FileTree
			className={"mt-3 rounded-lg border border-terminal-line"}
			model={model}
			style={{
				height,
				/*
				 * `content-box`, and without it this tree always scrolled.
				 *
				 * The height above is a whole number of rows, which is what the
				 * tree lays out inside itself. The border is this file's, and
				 * the page's reset makes every element `border-box` — so the
				 * two pixels of border came *out* of the height rather than
				 * sitting around it, leaving a viewport two pixels short of its
				 * own content and a scrollbar on a tree with one row in it.
				 */
				boxSizing: "content-box",
			}}
			onKeyDown={(event) => {
				// A keystroke meant for the rename input stays in the tree.
				if (isTyping(model)) event.stopPropagation();
			}}
			onClick={() => {
				if (!pressedDrawing.current) return;

				pressedDrawing.current = false;
				pressTrigger(model);
			}}
			onPointerDown={(event) => {
				pressedDrawing.current = pressedDrawnTrigger(event);
			}}
			onPointerOver={(event) => titleRowAt(model, event)}
			renderContextMenu={(item, context) => (
				<RowMenu context={context} item={item} onAct={act} />
			)}
		/>
	);
}

/**
 * Two corrections to how a row divides its width, and both are about the same
 * thing: which of the two facts on it survives being too narrow.
 *
 * **The size never gives up its room; the name is what gets cut.** The tree's
 * own rule is the other way round — the name takes what it needs and the
 * decoration lane takes what is left — which in a rail this narrow means
 * `@types-react@19.2.18.tgz` pushes `1.4 MB` down to `1…` and then to nothing.
 * That is the wrong one to lose: a size is four characters and answers a
 * question the name cannot. So the lane stops flexing and the name starts —
 * `flex: none` makes the size exactly as wide as `1.4 MB` is, and `flex: 1 1
 * auto` on the name makes it take the slack, which is also what holds the size
 * against the right edge of the row instead of trailing a short name in the
 * middle of it.
 *
 * **And the ellipsis is the browser's, not an overlaid marker.** The name is
 * drawn by a middle-truncating widget that positions its `…` absolutely over
 * the end of the text, revealed by a container query on the height of a second,
 * invisible copy of the same string. Here that mostly did not fire, so the
 * marker stayed at `opacity: 0` and the two halves ran together:
 * `@types-react@19.2.18.tgz` rendered as `@types-reacttgz`, which is not a
 * truncated name, it is a different one. Hiding the marker and asking for
 * `text-overflow: ellipsis` puts the cut back where it can never disagree with
 * the layout, because it *is* the layout.
 *
 * **Nothing else about the widget is touched, and that is deliberate.** An
 * earlier version of this flattened its grid to plain blocks, which cost the
 * `auto` third column that holds a short name against the *left* of its box —
 * so every folder name slid to the right-hand edge of the row. Its two segments
 * already shrink in the right order on their own; the marker was the only part
 * that needed replacing.
 *
 * `unsafeCSS` because none of this has a variable. The package offers one for
 * every colour and none for the lane widths, and names this the escape hatch
 * for exactly that case. It is read once, when the tree is constructed — so
 * editing it needs a reload rather than a hot update.
 */
const ROW_WIDTH_RULES = `
	[data-item-section='content'] {
		flex: 1 1 auto;
	}

	[data-item-section='decoration'] {
		flex: none;
		margin-left: 0.5rem;
	}

	[data-truncate-marker] {
		display: none;
	}

	[data-truncate-content='visible'] {
		overflow: hidden;
		text-overflow: ellipsis;
	}
`;

/**
 * The real `⋯` placed exactly over the drawn one on its row.
 *
 * The tree places its one real trigger by its own inline padding, which
 * `app.css` sets to zero so the rows run to the border. That padding is also
 * what kept the trigger clear of the scrollbar gutter, so without it the
 * trigger sat a gutter's width to the right of the `⋯` drawn in the row, and
 * the hovered row showed two of them. The gutter the tree measured is added
 * back here, which lines the two up whatever the scrollbar's width.
 */
const TRIGGER_RULES = `
	[data-type='context-menu-anchor'] {
		right: calc(
			var(--trees-context-menu-trigger-inline-offset) +
				var(--trees-scrollbar-gutter-measured, var(--trees-scrollbar-gutter))
		);
	}
`;

/**
 * Whether the tree is holding a text input that somebody is typing into.
 *
 * **Because a page-wide shortcut cannot tell.** The site toggles its theme on
 * `d`, from a listener on `window` that skips the keystroke when the event's
 * target is an input — which is the right check and cannot see this one. An
 * event leaving a shadow root is *retargeted*: to everything outside, it came
 * from `<file-tree-container>`, which is not an input and never will be. So
 * renaming a bundle to `bundle-dir` turned the lights on and off twice.
 *
 * The answer is asked of focus rather than of the event, and through the same
 * door: `document.activeElement` is the host, and the host's `shadowRoot` knows
 * which of its own children has the focus. Nested roots are followed for the
 * same reason, since one boundary hides the next as thoroughly as the first.
 *
 * Fixed here rather than in the shortcut, and that is the point: the shortcut
 * is not wrong, and it is not the only one. Anything the page binds to a bare
 * letter has this problem with any shadow root, so the boundary that causes it
 * is the boundary that should hold the keystroke back.
 */
const isTyping = (model: FileTreeModel): boolean => {
	let focused = model.getFileTreeContainer()?.shadowRoot?.activeElement ?? null;

	while (focused !== null) {
		if (focused instanceof HTMLElement) {
			if (focused.isContentEditable) return true;
			if (TYPING_TAGS.has(focused.tagName)) return true;
		}

		focused = focused.shadowRoot?.activeElement ?? null;
	}

	return false;
};

const TYPING_TAGS: ReadonlySet<string> = new Set(["INPUT", "SELECT", "TEXTAREA"]);

/**
 * The whole path, on the row the pointer is over.
 *
 * A `title` rather than anything drawn here, and that is the point: the rows
 * live in a shadow root inside a scroll container, so a tooltip of our own
 * would be clipped by the box it is trying to escape. The browser's own is
 * drawn over everything and costs no markup.
 *
 * Set on hover rather than rendered onto every row, because the tree
 * virtualises — a row element is reused for a different path as the list
 * scrolls, so a title written once is a title that goes stale. Written on every
 * pointer-over it cannot: the row being described is the row under the pointer.
 *
 * **The row is found by asking the shadow root what is at the pointer**, and
 * the first version of this searched the event instead and silently titled
 * nothing. A handler out here sees the event only after it has crossed the
 * shadow boundary, where `target` is the host element rather than anything the
 * tree drew. `elementFromPoint` asks the shadow root itself, which is the one
 * place the question has an unambiguous answer.
 *
 * The path and not the name alone. The name is what was truncated, so it is
 * what somebody is hovering to read — and the path contains it, plus the answer
 * to "which of the two `index.tgz` is this". It is the row's own path, in the
 * form the tree draws: relative to home, because that is the form every other
 * thing on this screen says it in.
 */
const titleRowAt = (model: FileTreeModel, event: PointerEvent<HTMLElement>): void => {
	const shadowRoot = model.getFileTreeContainer()?.shadowRoot;
	const row = shadowRoot
		?.elementFromPoint(event.clientX, event.clientY)
		?.closest("[data-item-path]");

	if (!(row instanceof HTMLElement)) return;

	// The path as the rest of the page says it, rather than as the tree holds
	// it: `~/bundles/react.tgz`, and a real separator on an absolute one. The
	// mark standing in for that separator is a rendering detail, and a tooltip
	// is the one place somebody might copy the text out of.
	row.title = shortenHome(resolveFromHome(row.dataset.itemPath ?? ""));
};

/**
 * Whether a press landed on the `⋯` drawn at the end of a row.
 *
 * **The `⋯` on each row is a drawing, not the button.** The tree keeps one real
 * trigger and moves it to the row that is hovered or focused; every other row
 * shows a picture of it that takes no pointer events. A mouse hovers before it
 * clicks, so the real trigger is already in place. A tap does not: it lands on
 * the row under the drawing, which only focuses the row and brings the real
 * trigger over, and the menu took a second tap.
 *
 * So the question is asked of geometry: the press is on the row itself, and
 * inside that row's action lane. A press on the real trigger is on the trigger
 * rather than a row, so it never counts, and the menu is never opened twice.
 * Asked at `pointerdown` because by `click` the row has re-rendered under the
 * pointer and the event is reported against the tree's root.
 */
const pressedDrawnTrigger = (event: PointerEvent<HTMLElement>): boolean => {
	const [target] = event.nativeEvent.composedPath();
	if (!(target instanceof HTMLElement) || target.dataset.itemPath === undefined) return false;

	const lane = target.querySelector("[data-item-section='action']")?.getBoundingClientRect();

	return lane !== undefined && event.clientX >= lane.left && event.clientX <= lane.right;
};

/** Presses the tree's one real menu trigger, once the focused row has moved it into place. */
const pressTrigger = (model: FileTreeModel): void => {
	requestAnimationFrame(() => {
		const trigger = model
			.getFileTreeContainer()
			?.shadowRoot?.querySelector("[data-type='context-menu-trigger']");

		if (trigger instanceof HTMLElement) trigger.click();
	});
};

type Action = "delete" | "download" | "rename";

type RowMenuProps = {
	context: ContextMenuOpenContext;
	item: ContextMenuItem;
	onAct: (action: Action, item: ContextMenuItem) => void;
};

/**
 * The three things to do with a row.
 *
 * **Through a portal, and it has to be.** The tree's own slot for this sits
 * inside the scroll container that holds the rows, so a menu opened on the last
 * visible row was clipped by it — which is exactly the row somebody is most
 * likely to be acting on after a run. `data-file-tree-context-menu-root` is how
 * the tree is told that a click out here is still a click inside its menu; the
 * attribute is the documented way to do this, and without it the first click on
 * a menu item is an outside click that closes the menu instead.
 *
 * Positioned after it is measured rather than from a guessed height, because
 * the rail is a scrolling column and a row can be anywhere in the viewport. The
 * unpositioned first paint is hidden, which is one frame nobody sees.
 */
function RowMenu(props: RowMenuProps) {
	const { context, item, onAct } = props;

	const { bottom, right, top } = context.anchorRect;

	const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });

	const ref = useCallback(
		(menu: HTMLDivElement | null) => {
			if (menu === null) return;

			// The tree focuses its menu's first element when it opens, and here
			// cannot: that element is out in a portal, and what the tree can
			// see in the slot is an empty div. So the menu takes focus itself,
			// from the callback ref rather than from `autoFocus` — the
			// attribute is a page-load affordance and reads as one.
			menu.querySelector("button")?.focus();

			const box = menu.getBoundingClientRect();
			const hasRoomBelow = bottom + box.height + GAP <= window.innerHeight;

			setStyle({
				top: hasRoomBelow ? bottom + GAP : Math.max(GAP, top - box.height - GAP),
				left: Math.max(
					GAP,
					Math.min(right - box.width, window.innerWidth - box.width - GAP),
				),
			});
		},
		[bottom, right, top],
	);

	const node = toNode(item.path, item.kind === "directory");
	const isFolder = node.isFolder;
	const isTheRoot = isRoot(node);

	// Named for what goes, because the three cases are three different things.
	// A folder row takes the folder; the root row takes what is *in* it and not
	// the directory itself, which is the difference between clearing a workspace
	// and deleting a home directory.
	const remove = isTheRoot ? "Delete all" : isFolder ? "Delete folder" : "Delete";

	function run(action: Action) {
		// The menu closes first, and for a rename it closes without taking the
		// focus back: the row is about to put an input where the name was, and
		// a close that restores focus to the row steals it from that input.
		context.close({ restoreFocus: action !== "rename" });
		onAct(action, item);
	}

	return createPortal(
		<div
			ref={ref}
			className={
				"fixed z-50 min-w-44 rounded-lg border border-terminal-line bg-background p-1 shadow-lg"
			}
			data-file-tree-context-menu-root={"true"}
			role={"menu"}
			style={style}
		>
			{/*
			 * The root is not a folder a run made — it is the place runs write
			 * to — so it offers neither of the two things that would treat it
			 * as one. Downloading it would be a ZIP of a directory like `/tmp`,
			 * and the rule above this tree already has a
			 * download-all that names its own archive; renaming it is a command
			 * that fails. What is left is the one entry that means something
			 * for a root, and it means the same thing there as anywhere else.
			 */}
			{isTheRoot ? null : (
				<MenuItem
					icon={isFolder ? <FolderDown aria-hidden /> : <Download aria-hidden />}
					onClick={() => run("download")}
				>
					{isFolder ? "Download as ZIP" : "Download"}
				</MenuItem>
			)}

			{isTheRoot ? null : (
				<MenuItem icon={<Pencil aria-hidden />} onClick={() => run("rename")}>
					Rename
				</MenuItem>
			)}

			<MenuItem icon={<Trash2 aria-hidden />} onClick={() => run("delete")}>
				{remove}
			</MenuItem>
		</div>,
		document.body,
	);
}

/** How far a menu keeps off the thing it is anchored to, and off the viewport's edges. */
const GAP = 4;

type MenuItemProps = {
	icon: ReactNode;
	onClick: () => void;
};

function MenuItem(props: PropsWithChildren<MenuItemProps>) {
	const { icon, onClick, children } = props;

	return (
		<button
			className={
				"flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm text-terminal-ink transition-colors duration-200 hover:bg-terminal-screen focus-visible:bg-terminal-screen focus-visible:outline-none [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-terminal-dim"
			}
			role={"menuitem"}
			type={"button"}
			onClick={onClick}
		>
			{icon}
			{children}
		</button>
	);
}

/**
 * A row's path as the rest of the panel says it.
 *
 * The tree writes a directory with a trailing separator — `bundles/` — which
 * is how it tells a folder from a file of the same name. Everything downstream
 * of here is a shell argument, and `mv ~/bundles/ x` is a different request
 * from `mv ~/bundles x` on a real filesystem. The root keeps its slash because
 * without it there is nothing left of it.
 */
const toNode = (path: string, isFolder: boolean): ArtifactNode => {
	const trimmed = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;

	return { isFolder, path: trimmed, name: trimmed.slice(trimmed.lastIndexOf("/") + 1) };
};

/**
 * Whether a row is a place rather than something a run wrote.
 *
 * The tree draws paths as you would type them from the prompt, so home has no
 * row at all — but `--out /tmp/bundles` still has to hang from something, and
 * `∕tmp` is it. It is in the panel because the artifacts are in it, which makes
 * it the one row that cannot be renamed and the one whose deletion means the
 * things *inside* it. `∕tmp/bundles` below it is an ordinary folder that a run
 * made, and behaves like one.
 *
 * `rm -r /tmp` is still a line anybody can type at the prompt beside this. The
 * shell is not being protected from its user; a button is being kept from
 * meaning something nobody clicked it for.
 */
export const isRoot = (node: ArtifactNode): boolean => isRootPath(node.path);

/** A first-level entry outside home — the mark, with nothing under it yet. */
const isRootPath = (path: string): boolean => path.startsWith(ROOT_MARK) && !path.includes("/");

/**
 * What clearing the whole list points `rm -r` at.
 *
 * The top-level rows, except that a root is opened one step further: deleting
 * everything shown must not compose to `rm -r /tmp`, which is a request nobody
 * made of a directory this page does not own. A root with nothing under it is
 * left alone rather than expanded to nothing — that is a file called `/x.tgz`,
 * and it is its own target.
 */
export const clearTargets = (paths: ReadonlyArray<string>): ReadonlyArray<string> =>
	entriesUnder("", paths).flatMap((entry) => {
		const children = entriesUnder(`${entry}/`, paths);

		return isRootPath(entry) && children.length > 0 ? children : [entry];
	});

/**
 * The entries a folder row draws directly under it.
 *
 * What "delete everything here" resolves to, both on a root row and on the
 * panel's own clear-all — which is the same question with `prefix` empty. Every
 * path below the level is folded to its first segment, so twelve tarballs
 * across three bundle directories come back as those three directories: what
 * the tree draws, and the shortest way to name them to `rm`.
 *
 * Deduplicated, in the order the paths arrive, which is the order the run wrote
 * them.
 */
const entriesUnder = (prefix: string, paths: ReadonlyArray<string>): ReadonlyArray<string> => {
	const names = new Set<string>();

	for (const path of paths) {
		if (!path.startsWith(prefix)) continue;

		names.add(firstSegment(path.slice(prefix.length)));
	}

	return [...names].map((name) => `${prefix}${name}`);
};

/**
 * The first thing in a path.
 *
 * Safe as the plain split it looks like, and only because of what `ROOT_MARK`
 * is for: no path the tree is given begins with a separator, so none has an
 * empty first segment. One that did would be every other path's ancestor, and
 * the first removal anywhere would take the whole tree.
 */
const firstSegment = (path: string): string => {
	const separator = path.indexOf("/");

	return separator === -1 ? path : path.slice(0, separator);
};

/** The entries directly under one folder row. */
export const childrenOf = (
	node: ArtifactNode,
	paths: ReadonlyArray<string>,
): ReadonlyArray<string> =>
	entriesUnder(node.path.endsWith("/") ? node.path : `${node.path}/`, paths);

/** What one change to the artifact list means for the tree holding the last one. */
export type TreeUpdates = {
	/** Paths, or the topmost directory that emptied when they went. */
	readonly removed: ReadonlyArray<string>;
	/** Still there, at a different size — the row's decoration is stale. */
	readonly resized: ReadonlyArray<string>;
	readonly added: ReadonlyArray<string>;
};

/**
 * The difference between two artifact lists, as things to do to a tree.
 *
 * **A removal is named as high as it can be**, and that is the whole of why
 * this is not three `filter` calls. Removing the last two files in
 * `bundles/react` leaves the tree holding an empty `bundles/react` — the store
 * prunes nothing, because a directory it was told about is a directory it
 * keeps. So a path whose every ancestor has also emptied is reported as the
 * topmost of them, which removes the files and the folders they were the reason
 * for in one operation.
 *
 * Exported for its own test: this is the arithmetic between what a run wrote
 * and what is on the screen, and it is worth pinning without a browser.
 */
export const updatesBetween = (
	before: ReadonlyArray<ArtifactFile>,
	after: ReadonlyArray<ArtifactFile>,
): TreeUpdates => {
	const sizeBefore = new Map(before.map((file) => [file.path, file.bytes]));
	const paths = after.map((file) => file.path);
	const surviving = new Set(paths);

	const removed = new Set<string>();
	for (const file of before) {
		if (surviving.has(file.path)) continue;

		const emptied = ancestorsOf(file.path).find(
			(ancestor) => !paths.some((path) => path.startsWith(`${ancestor}/`)),
		);
		removed.add(emptied ?? file.path);
	}

	return {
		removed: [...removed],
		resized: after.flatMap((file) => {
			const was = sizeBefore.get(file.path);

			return was === undefined || was === file.bytes ? [] : file.path;
		}),
		added: after.flatMap((file) => (sizeBefore.has(file.path) ? [] : file.path)),
	};
};

/** Every directory a path hangs from, shallowest first. */
const ancestorsOf = (path: string): ReadonlyArray<string> => {
	const found: Array<string> = [];

	let at = path.indexOf("/");
	while (at !== -1) {
		found.push(path.slice(0, at));
		at = path.indexOf("/", at + 1);
	}

	return found;
};

/**
 * The size, riding the end of a file's row.
 *
 * Files only. A directory's size is the sum of what is under it, which is a
 * number this panel would have to compute and then keep in step with a
 * filesystem that changes under it — and `du -h` is one command away in the
 * terminal beside it.
 */
const decorate = (
	item: ContextMenuItem,
	files: ReadonlyArray<ArtifactFile>,
): FileTreeRowDecoration | null => {
	if (item.kind === "directory") return null;

	const file = files.find((candidate) => candidate.path === item.path);

	return file === undefined ? null : { text: formatBytes(file.bytes) };
};
