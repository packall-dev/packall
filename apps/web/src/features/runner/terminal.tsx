/**
 * The terminal the shell runs in.
 *
 * `wterm` is a real VT emulator — it renders to the DOM, so selection, copy,
 * browser find and screen readers all work, and it interprets the control
 * sequences the CLI and the line editor emit rather than needing them
 * stripped. That is what lets the page show genuine output: the same
 * `[2K` repaint that draws one updating line in a shell draws one
 * updating line here.
 *
 * Clicking it is deliberately not handled here. `wterm` already focuses on
 * click *unless the selection is non-empty*, which is what keeps a drag across
 * the output selectable — an `onClick` that focuses unconditionally ends the
 * drag and clears it, so the one thing anybody wants from a terminal after a
 * failure, copying the error, silently stops working. Ctrl-C with a selection
 * is passed through to the browser for the same reason.
 *
 * This component is only the screen and the wiring. Everything that makes it a
 * shell lives in `shell/`. What is here beyond the wiring is two corrections to
 * how the emulator behaves in a page, and both read as bugs in the CLI until
 * you measure them:
 *
 * - **The scrollbar must not cost columns.** It is 17px wide, which at this
 *   font is exactly two — and the progress renderer draws its line to fill
 *   `columns - 1`. So the moment enough output arrived for the scrollbar to
 *   appear, the screen narrowed under a line still being drawn at the old
 *   width, that line wrapped, and `\r[2K` — which clears *one* row —
 *   left the wrapped remainder behind. Every tick then added a row instead of
 *   replacing one, which looks exactly like a renderer that has forgotten how
 *   to repaint. `scrollbar-gutter: stable` reserves the space up front, so the
 *   width never changes and the question never arises.
 * - **Following the output has to reach the bottom.** See `useRowAlignedHeight`.
 */
import { Terminal, useTerminal } from "@wterm/react";
import { toast } from "sonner";

import { useEffect, useRef, useState } from "react";

import type { ArtifactStore } from "./shell/artifacts";
import type { AttachedFile, Session } from "./shell/session";
import { createSession } from "./shell/session";

/**
 * A command the page asked the terminal to run. A new object runs it again.
 *
 * A line rather than an argument array, because the shell parses lines and
 * because it is the same string the command block displays — so what runs is
 * demonstrably what was shown, rather than two renderings of one intent.
 */
export type RunRequest = {
	readonly line: string;
};

type Props = {
	request?: RunRequest | undefined;
	/** Files to place in the shell, read in the page and never sent anywhere. */
	files?: ReadonlyArray<AttachedFile> | undefined;
	artifacts: ArtifactStore;
	/** Height of the screen, as a Tailwind class. */
	className?: string | undefined;
};

const DEFAULT_COLUMNS = 80;
const DEFAULT_ROWS = 24;

export function CommandTerminal(props: Props) {
	const { request, files, artifacts, className = "h-[32rem]" } = props;

	const { ref, write } = useTerminal();
	const sessionRef = useRef<Session | undefined>(undefined);
	const requestRef = useRef<RunRequest | undefined>(undefined);
	const [isReady, setIsReady] = useState(false);

	useRowAlignedHeight(ref, isReady);

	// `columns` and `rows` below read the terminal through a ref, and listing
	// those reads as dependencies is the cached width this exists to avoid.
	// Scoped to this one effect: `disable-next-line` does not suppress this rule
	// (oxlint 1.77), so a block is the narrowest form available.
	/* oxlint-disable react-hooks/exhaustive-deps */
	useEffect(() => {
		if (!isReady) return;

		const session = createSession({
			write,
			// Asked of the terminal at the moment a command starts, not cached
			// from an `onResize` callback. The progress renderer pads its line to
			// exactly this many columns, so being four too high — which is what a
			// default of 80 is on a 76-column screen — makes every frame wrap, and
			// the `[2K` repaint then only clears the second half of it. The
			// symptom is a progress line that stair-steps down the screen, which
			// reads as a broken renderer rather than a wrong number.
			columns: () => ref.current?.instance?.cols ?? DEFAULT_COLUMNS,
			// Asked at the same moment and for a related reason: a prompt draws
			// several rows and erases them again by counting.
			rows: () => ref.current?.instance?.rows ?? DEFAULT_ROWS,
			artifacts,
			onDownload: saveToDisk,
			onDownloadPending: showDownloadToast,
		});

		sessionRef.current = session;
		session.boot();

		// Run is a button on a page and booting loads a WASM shell, so the two
		// can genuinely cross. The request waits rather than vanishing.
		const pending = requestRef.current;
		requestRef.current = undefined;
		if (pending !== undefined) session.submit(pending.line);

		return () => {
			session.dispose();
			sessionRef.current = undefined;
		};
	}, [isReady, write, artifacts]);
	/* oxlint-enable react-hooks/exhaustive-deps */

	// Attaching is a write into the shell's filesystem rather than a prop the
	// run reads, so the file is there for anything typed afterwards — including
	// a command that has nothing to do with the control it came from.
	useEffect(() => {
		if (files === undefined) return;

		for (const file of files) sessionRef.current?.attach(file);
	}, [files]);

	useEffect(() => {
		if (request === undefined) return;

		const session = sessionRef.current;
		if (session === undefined) {
			requestRef.current = request;
			return;
		}

		session.submit(request.line);
	}, [request]);

	return (
		// `autoResize` derives columns and rows from the element, so the element
		// needs a size of its own — left to grow with its content it reports a row
		// count taken from the output it has already printed, and then grows again.
		<Terminal
			ref={ref}
			autoResize
			cursorBlink
			className={`scrollbar-gutter-stable rounded border border-terminal-line px-2 ${className}`}
			onData={(data: string) => sessionRef.current?.feed(data)}
			onReady={() => setIsReady(true)}
		/>
	);
}

/**
 * Keeps the visible area a whole number of rows tall.
 *
 * This is one rounding error, and fixing it fixes two visible bugs — which is
 * why there is no scroll handling in this file at all.
 *
 * `wterm` follows its own output by pinning to
 * `floor(maxScroll / rowHeight) * rowHeight`, and `maxScroll` reduces to
 * `contentHeight - visibleHeight`. So when the visible height is not a whole
 * number of rows, that pin lands `maxScroll % rowHeight` pixels above the
 * bottom — and with `wterm`'s own 12px padding, that remainder was 7px:
 *
 * - **The screen shook while typing.** Every keystroke is a write, every write
 *   re-pins, and each re-pin moved the view by those 7px.
 * - **It stopped following after the first burst.** `wterm` asks
 *   `maxScroll - scrollTop < 5` to decide whether it is still at the bottom,
 *   and its own pin had just left a 7px gap. So the next write concluded the
 *   reader had scrolled away, and it never followed again. Measured: three
 *   identical bursts left gaps of 7px, 1367px, 1367px.
 *
 * With the remainder at zero the pin is exact, the gap is zero, and both go
 * away — `wterm`'s scrolling is correct, including the part that leaves you
 * alone when you have scrolled up to read something.
 *
 * Computed rather than hard-coded: the remainder depends on the row height,
 * which depends on the font and the browser's zoom, so a constant that divides
 * evenly today stops dividing evenly the moment somebody presses Ctrl-+. This
 * asks the rows how tall they actually are, and asks again when the box
 * changes size.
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

			// Measured against the border box, which the padding sits inside, so
			// this converges rather than chasing its own last answer.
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

/** Only what the pin reads, so this does not depend on `wterm`'s whole surface. */
type WTermLike = {
	readonly element: HTMLElement;
	readonly rows: number;
};

/**
 * The only way out of the page.
 *
 * An object URL over a blob, revoked immediately — the anchor has already been
 * clicked by then, and the browser holds its own reference for the length of
 * the download. Leaving it alive would pin the bundle's bytes in memory for as
 * long as the tab is open, which for a few hundred megabytes of tarball is not
 * a rounding error.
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
