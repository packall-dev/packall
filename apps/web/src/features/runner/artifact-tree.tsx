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

import { bytes as formatBytes } from "@packall/host/cli";
import { resolveFromHome, ROOT_MARK, shortenHome } from "@/lib/browser";

/** A file, or a folder with files under it. */
export type ArtifactNode = {
	readonly isFolder: boolean;
	/** As the row shows it, `bundles/react`, never with a trailing slash. */
	readonly path: string;
	readonly name: string;
};

export type ArtifactFile = {
	readonly path: string;
	readonly bytes: number;
};

type Props = {
	/** Memoised by the caller, because a new array rebuilds the tree. */
	files: ReadonlyArray<ArtifactFile>;
	/** Rows shown before the tree scrolls. */
	maxRows: number;
	onDelete: (node: ArtifactNode) => void;
	onDownload: (node: ArtifactNode) => void;
	onRename: (node: ArtifactNode, to: string) => void;
};

export function ArtifactTree(props: Props) {
	const { files, maxRows, onDelete, onDownload, onRename } = props;

	/* `useFileTree` reads its options once, at construction, so its callbacks read the current
	   props through this ref. */
	const latest = useRef({ files, onRename });
	useEffect(() => {
		latest.current = { files, onRename };
	});

	// Read once, at construction. The effect below tells the tree about every later change.
	const paths = useMemo(() => files.map((file) => file.path), [files]);

	const { model } = useFileTree({
		paths,

		// A collapsed tree would hide what a run just wrote.
		initialExpansion: "open",

		// Folding single-child directories into one row would leave no row for each folder to act
		// on, and `--out bundles/nested` makes two directories.
		flattenEmptyDirectories: false,

		// 24px rows, because the column also holds the packages, the command and the flags.
		density: "compact",

		icons: {
			set: "standard",
			// Monochrome, because the accent is the only colour the page uses.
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

		// The button is on every row, because a right-click menu is hard to find and a touch screen
		// has no hover.
		composition: {
			contextMenu: { enabled: true, triggerMode: "both", buttonVisibility: "always" },
		},

		// Keeps the folder that names the bundle in view while its contents scroll.
		stickyFolders: true,

		renderRowDecoration: ({ item }) => decorate(item, latest.current.files),

		unsafeCSS: `${ROW_WIDTH_RULES}${TRIGGER_RULES}`,
	});

	/* Applies changes rather than calling `resetPaths`, which rebuilds the store and reopens
	   every folder somebody collapsed.

	   The tree moves a renamed row before `mv` has run, and `add` throws on a path it already
	   has, so each change asks `getItem` first. */
	const previous = useRef(files);
	useEffect(() => {
		const { added, removed, resized } = updatesBetween(previous.current, files);
		previous.current = files;

		const operations: Array<FileTreeBatchOperation> = [];

		for (const path of removed) {
			if (model.getItem(path) !== null)
				operations.push({ type: "remove", path, recursive: true });
		}

		// A rerun into the same `--out` changes sizes and not the tree, so nothing else would
		// repaint the row.
		for (const path of resized) {
			if (model.getItem(path) === null) continue;

			operations.push({ type: "remove", path, recursive: true }, { type: "add", path });
		}

		for (const path of added) {
			if (model.getItem(path) === null) operations.push({ type: "add", path });
		}

		if (operations.length > 0) model.batch(operations);
	}, [files, model]);

	// Asked of the model, because the number of visible rows changes when somebody collapses a
	// folder.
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

		// Rename opens the row's own input, and the model reports the new name through `onRename`.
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
				/* The height is a whole number of rows, so the border has to sit outside it. The
				   page's `border-box` reset would take the border out of the height and make a
				   one-row tree scroll. */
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
 * Decides which part of a row gives way when it is too narrow.
 *
 * The size keeps its width and the name is cut. By default the name takes what it needs and pushes
 * the size out.
 *
 * The ellipsis is the browser's. The tree draws names with a middle-truncating widget whose marker
 * can stay hidden, which showed `@types-react@19.2.18.tgz` as `@types-reacttgz`. Leave the rest of
 * that widget's grid alone: its third column keeps short names on the left.
 *
 * `unsafeCSS` because the package has no variable for these widths. It is read once, when the tree
 * is constructed, so an edit needs a reload.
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
 * Places the real `⋯` exactly over the drawn one on its row. The tree offsets its trigger by its
 * own inline padding, which `app.css` sets to zero so the rows reach the border. The scrollbar
 * gutter that padding covered is added back here, or a hovered row shows two.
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
 * Whether somebody is typing in a text input inside the tree.
 *
 * The site toggles its theme on `d` from a `window` listener that skips inputs. An event leaving a
 * shadow root is retargeted to `<file-tree-container>`, so that check cannot see this input. This
 * follows `activeElement` through nested shadow roots instead, and covers any other single-letter
 * shortcut.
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
 * Puts the whole path in the `title` of the row under the pointer. The browser draws a title over
 * everything, while a tooltip here would be clipped by the scroll container.
 *
 * Set on hover because the tree reuses row elements as it scrolls. The row comes from the shadow
 * root's `elementFromPoint`, because the event's `target` is the host element by the time it
 * arrives here.
 */
const titleRowAt = (model: FileTreeModel, event: PointerEvent<HTMLElement>): void => {
	const shadowRoot = model.getFileTreeContainer()?.shadowRoot;
	const row = shadowRoot
		?.elementFromPoint(event.clientX, event.clientY)
		?.closest("[data-item-path]");

	if (!(row instanceof HTMLElement)) return;

	// The path as the rest of the page shows it, with a real separator in place of the mark,
	// because a title can be copied.
	row.title = shortenHome(resolveFromHome(row.dataset.itemPath ?? ""));
};

/**
 * Whether a press landed on the `⋯` drawn at the end of a row.
 *
 * The tree keeps one real trigger and moves it to the row that is hovered or focused. Every other
 * row only draws one. A tap lands on the drawing and focuses the row, so without this the menu
 * would take a second tap.
 *
 * Asked at `pointerdown`, because by `click` the row has re-rendered under the pointer and the
 * event is reported against the tree's root.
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
 * The menu for one row, drawn through a portal because the tree's own slot is clipped by its scroll
 * container. `data-file-tree-context-menu-root` tells the tree that a click in the menu is not an
 * outside click. It is hidden until it is measured and placed.
 */
function RowMenu(props: RowMenuProps) {
	const { context, item, onAct } = props;

	const { bottom, right, top } = context.anchorRect;

	const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });

	const ref = useCallback(
		(menu: HTMLDivElement | null) => {
			if (menu === null) return;

			// The tree focuses the first element in its slot, which is empty because the menu is in
			// a portal.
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

	// Deleting the root row removes what is in it, not the directory itself.
	const remove = isTheRoot ? "Delete all" : isFolder ? "Delete folder" : "Delete";

	function run(action: Action) {
		// Restoring focus to the row on a rename would take it from the input the row is about to
		// show.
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
			{/* The root is where runs write, not a folder a run made, so it offers no download
			    or rename. */}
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
 * A row's path as the rest of the panel spells it. The tree writes a directory with a trailing
 * separator, `bundles/`, and `mv ~/bundles/ x` differs from `mv ~/bundles x`. The root keeps its
 * slash.
 */
const toNode = (path: string, isFolder: boolean): ArtifactNode => {
	const trimmed = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;

	return { isFolder, path: trimmed, name: trimmed.slice(trimmed.lastIndexOf("/") + 1) };
};

/**
 * Whether a row is a place runs write to rather than something a run wrote. Home has no row, but
 * `--out /tmp/bundles` hangs from `∕tmp`. That row cannot be renamed, and deleting it deletes what
 * is in it.
 */
export const isRoot = (node: ArtifactNode): boolean => isRootPath(node.path);

const isRootPath = (path: string): boolean => path.startsWith(ROOT_MARK) && !path.includes("/");

/**
 * What clearing the whole list removes: the top-level rows, with a root opened one step further so
 * it never composes to `rm -r /tmp`. A root with nothing under it is a file such as `/x.tgz`, and
 * is its own target.
 */
export const clearTargets = (paths: ReadonlyArray<string>): ReadonlyArray<string> =>
	entriesUnder("", paths).flatMap((entry) => {
		const children = entriesUnder(`${entry}/`, paths);

		return isRootPath(entry) && children.length > 0 ? children : [entry];
	});

/**
 * The entries drawn directly under a folder row, or at the top level when `prefix` is empty. Each
 * once, in the order the run wrote them.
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
 * Relies on `ROOT_MARK`: no path in the tree begins with a separator, so no first segment is empty.
 */
const firstSegment = (path: string): string => {
	const separator = path.indexOf("/");

	return separator === -1 ? path : path.slice(0, separator);
};

export const childrenOf = (
	node: ArtifactNode,
	paths: ReadonlyArray<string>,
): ReadonlyArray<string> =>
	entriesUnder(node.path.endsWith("/") ? node.path : `${node.path}/`, paths);

export type TreeUpdates = {
	/** Paths, or the topmost directory that emptied when they went. */
	readonly removed: ReadonlyArray<string>;
	/** Still there, at a different size — the row's decoration is stale. */
	readonly resized: ReadonlyArray<string>;
	readonly added: ReadonlyArray<string>;
};

/**
 * The difference between two artifact lists, as changes to the tree. The store keeps a directory
 * after its last file goes, so a removal names the topmost directory that emptied.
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
 * Files only. A directory's size would have to be kept in step with the filesystem, and `du -h`
 * gives it.
 */
const decorate = (
	item: ContextMenuItem,
	files: ReadonlyArray<ArtifactFile>,
): FileTreeRowDecoration | null => {
	if (item.kind === "directory") return null;

	const file = files.find((candidate) => candidate.path === item.path);

	return file === undefined ? null : { text: formatBytes(file.bytes) };
};
