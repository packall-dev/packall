import { Terminal, useTerminal } from "@wterm/react";
import { toast } from "sonner";

import type { KeyboardEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";

import type { ArtifactStore } from "./shell/artifacts";
import type { AttachedFile, Session } from "./shell/session";
import { createSession } from "./shell/session";
import { exitStep } from "./terminal-exit";

const armedHint = "Press Tab or Shift+Tab to leave the terminal.";

/**
 * A command the page asked the terminal to run. A new object runs it again. A line rather than an
 * argument array, so what runs is the string the command block shows.
 */
export type RunRequest = {
	readonly line: string;
};

type Props = {
	request?: RunRequest | undefined;
	/** Files to place in the shell, read in the page and never sent. */
	files?: ReadonlyArray<AttachedFile> | undefined;
	artifacts: ArtifactStore;
	/** The screen's height, as a Tailwind class. */
	className?: string | undefined;
};

const DEFAULT_COLUMNS = 80;
const DEFAULT_ROWS = 24;

export function CommandTerminal(props: Props) {
	const { request, files, artifacts, className = "h-[32rem]" } = props;

	const { ref, write } = useTerminal();
	const sessionRef = useRef<Session | undefined>(undefined);
	const [isReady, setIsReady] = useState(false);
	const [isExitArmed, setIsExitArmed] = useState(false);
	const hintId = useId();

	useRowAlignedHeight(ref, isReady);

	// `columns` and `rows` read the terminal through a ref, and listing them as dependencies would
	// cache the width. `disable-next-line` does not suppress this rule in oxlint 1.77, so the block
	// covers this one effect.
	/* oxlint-disable react-hooks/exhaustive-deps */
	useEffect(() => {
		if (!isReady) return;

		const session = createSession({
			write,
			// Read when a command starts, not cached from `onResize`. The progress renderer pads
			// its line to this many columns, so a number that is too high wraps every frame, and
			// the `[2K` repaint then clears only half of it.
			columns: () => ref.current?.instance?.cols ?? DEFAULT_COLUMNS,
			// A prompt erases its rows by counting them.
			rows: () => ref.current?.instance?.rows ?? DEFAULT_ROWS,
			artifacts,
			onDownload: saveToDisk,
			onDownloadPending: showDownloadToast,
		});

		sessionRef.current = session;
		session.boot();

		return () => {
			session.dispose();
			sessionRef.current = undefined;
		};
	}, [isReady, write, artifacts]);
	/* oxlint-enable react-hooks/exhaustive-deps */

	// Attaching writes into the shell's filesystem, so any later command can read the file.
	useEffect(() => {
		if (files === undefined) return;

		for (const file of files) sessionRef.current?.attach(file);
	}, [files, isReady]);

	// Queue attachments before a Run requested while the terminal was loading.
	useEffect(() => {
		if (request !== undefined) sessionRef.current?.submit(request.line);
	}, [request, isReady]);

	// `wterm` hides its textarea from assistive technology, although the textarea
	// takes the focus.
	useEffect(() => {
		const input = ref.current?.instance?.element.querySelector("textarea");
		if (!isReady || !input) return;

		input.removeAttribute("aria-hidden");
		input.setAttribute("aria-label", "Terminal input");
		input.setAttribute("aria-describedby", hintId);
	}, [ref, isReady, hintId]);

	// Runs in the capture phase because `wterm` cancels every key on the textarea,
	// and a cancelled Tab does not move focus.
	function handleKeyDownCapture(event: KeyboardEvent) {
		if (event.nativeEvent.isComposing) return;

		const step = exitStep(isExitArmed, event.key);
		setIsExitArmed(step.isArmed);
		if (step.isLeaving) event.stopPropagation();
	}

	return (
		// `autoResize` derives columns and rows from the element, so the element needs a height of
		// its own. Growing with its content, it would count the rows it had already printed and
		// grow again.
		//
		// `scrollbar-gutter-stable`, because a scrollbar appearing during a run takes two columns,
		// and every later progress frame would wrap.
		//
		// No `onClick`: `wterm` focuses on click only when the selection is collapsed, and focusing
		// always would clear a selection somebody wants to copy.
		//
		// Keep `className` constant. `wterm` adds its own classes to this element, and a new value
		// would make React remove them.
		<>
			<Terminal
				ref={ref}
				autoResize
				cursorBlink
				aria-multiline={undefined}
				className={`scrollbar-gutter-stable rounded border border-terminal-line px-2 ${className}`}
				role={"group"}
				onBlur={() => setIsExitArmed(false)}
				onData={(data: string) => sessionRef.current?.feed(data)}
				onKeyDownCapture={handleKeyDownCapture}
				onReady={() => setIsReady(true)}
			/>
			<p className={"mt-2 shrink-0 text-xs text-terminal-dim"} id={hintId}>
				{isExitArmed
					? armedHint
					: "To leave the terminal with the keyboard, press Esc, then Tab."}
			</p>
			{/* Separate from the visible hint, which changes back after the focus has left. */}
			<p className={"sr-only"} role={"status"}>
				{isExitArmed ? armedHint : null}
			</p>
		</>
	);
}

/**
 * Keeps the visible area a whole number of rows tall.
 *
 * `wterm` follows its output by pinning to `floor(maxScroll / rowHeight) * rowHeight`, so a partial
 * row leaves the pin short of the bottom. Each keystroke then moves the view by that remainder, and
 * at 5px or more `wterm` concludes that the reader has scrolled away and stops following.
 *
 * Measured rather than fixed, because the row height depends on the font and the browser's zoom.
 */
const useRowAlignedHeight = (
	ref: { current: { instance: WTermLike | null } | null },
	isReady: boolean,
) => {
	useEffect(() => {
		if (!isReady) return;

		const element = ref.current?.instance?.element;
		if (element === undefined || element === null) return;

		const align = () => {
			const rowHeight = element.querySelector(".term-row")?.getBoundingClientRect().height;
			if (rowHeight === undefined || rowHeight <= 0) return;

			// Measured against the border box, which the padding sits inside, so this converges.
			const visible = element.clientHeight;
			const whole = Math.floor(visible / rowHeight) * rowHeight;

			element.style.paddingBlock = `${Math.max(0, (visible - whole) / 2)}px`;
		};

		align();

		const observer = new ResizeObserver(align);
		observer.observe(element);

		return () => observer.disconnect();
	}, [ref, isReady]);
};

/** Only the parts of `wterm` this file reads. */
type WTermLike = {
	readonly element: HTMLElement;
	readonly rows: number;
};

/**
 * Saves through an object URL over a blob, revoked at once. The browser keeps its own reference for
 * the download, and leaving the URL alive would hold the bundle in memory while the tab is open.
 */
const saveToDisk = (path: string, bytes: Uint8Array) => {
	// The filesystem returns an ArrayBuffer in the browser. Keep the SharedArrayBuffer
	// branch for the declared type without copying the ordinary, potentially huge file.
	const content = bytes.buffer instanceof ArrayBuffer ? bytes.buffer : bytes.slice().buffer;
	const url = URL.createObjectURL(new Blob([content], { type: "application/octet-stream" }));
	const anchor = document.createElement("a");

	anchor.href = url;
	anchor.download = path.split("/").at(-1) ?? "download";
	anchor.click();

	URL.revokeObjectURL(url);
};

const showDownloadToast = (download: Promise<unknown>, abort: () => void) => {
	toast.promise(download, {
		loading: "Preparing download",
		success: { message: "Download ready", cancel: null },
		error: { message: "Download failed", cancel: null },
		cancel: { label: "Cancel", onClick: abort },
	});
};
