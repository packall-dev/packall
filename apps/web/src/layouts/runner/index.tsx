import type { PropsWithChildren } from "react";

import { AnnouncementNotice, PreviewBanner } from "@/features/notices";
import { CommandBlock, ContextRail, TerminalCanvas, WorkspaceDetails } from "@/features/runner";
import { Header } from "./header";
import type { RunnerMode } from "./mode";
import { ModeTabs } from "./mode-tabs";
import { RunBar } from "./run-bar";

export type { RunnerMode } from "./mode";

type Props = {
	mode: RunnerMode;
	isBlocked: boolean;
	onRun: () => void;
};

/** Layout inspired by {@link [Better T Stack](https://www.better-t-stack.dev/new)}. */
export function RunnerLayout(props: PropsWithChildren<Props>) {
	const { mode, isBlocked, onRun, children } = props;

	return (
		/*
		 * The workspace names its own surface rather than inheriting the body's.
		 * The rail's action block is stuck to the foot of a scrolling column, so
		 * it has to paint an opaque background for the rows to pass behind — and
		 * a background it paints from a token has to be the *same* token as the
		 * thing around it, or the sticky block is a visibly different shade of
		 * the page. Naming it once here is what makes that true.
		 *
		 * One viewport tall, in `dvh` rather than `vh`: on a phone `vh` is the
		 * height after the browser hides its toolbars, so a frame sized in it
		 * overflows until you scroll. The page itself never scrolls. A preview
		 * banner and an announcement are rows of the frame and take their
		 * height from the workspace, whose panes scroll on their own.
		 * `overflow-clip` rather than `hidden`, so focus cannot scroll the
		 * frame out of line.
		 *
		 * On a `short:` viewport the rows do not fit, so the frame becomes an
		 * ordinary page: the header, command and tabs scroll away, and the
		 * terminal's region is a viewport tall on its own.
		 */
		<div
			className={
				"@container flex h-[100dvh] flex-col overflow-clip bg-background [--runner-header-height:3.75rem] short:h-auto short:min-h-[100dvh] short:overflow-x-clip short:overflow-y-visible"
			}
		>
			<PreviewBanner />
			<Header />
			<div className={"shrink-0 px-4 pt-3 empty:hidden lg:px-6"}>
				<AnnouncementNotice variant={"row"} />
			</div>

			<div className={"flex min-h-0 flex-1 flex-col lg:flex-row short:flex-none"}>
				{/*
				 * The rail, on a screen with room for a column beside the canvas.
				 * Not mounted at all below `lg` — the narrow layout takes the
				 * same regions and puts each one where it belongs there.
				 *
				 * **Resizable, and by the browser's own handle.** The artifact
				 * tree indents every level, so a bundle three directories deep
				 * runs out of column before it runs out of name — and twenty-one
				 * rem is the right *default* rather than the right width for
				 * every run. `resize` needs an overflow other than `visible` to
				 * apply at all, which this already has because the rail scrolls;
				 * the only thing added is the property and the two bounds that
				 * keep it from being dragged to nothing or over the terminal.
				 *
				 * The handle it draws sits in the bottom corner rather than
				 * along the edge, which is the price of not writing a drag
				 * implementation: pointer capture, a cursor that has to survive
				 * leaving the element, and a width in React state that would
				 * then fight the one the browser sets.
				 *
				 * Nothing has to be told about the new width. The canvas beside
				 * this is `flex-1` and takes what is left, and the terminal
				 * inside it fits itself with a `ResizeObserver` — so dragging
				 * the rail reflows the screen to the column count it now has.
				 */}
				<div
					className={
						"hidden shrink-0 border-terminal-line lg:flex lg:w-84 lg:max-w-180 lg:min-w-[18rem] lg:resize-x lg:flex-col lg:overflow-y-auto lg:border-r lg:px-5 lg:py-6 short:lg:sticky short:lg:top-0 short:lg:h-[100dvh] short:lg:self-start"
					}
				>
					<ContextRail onRun={onRun} />
				</div>

				{/*
				 * The canvas column takes everything the rail leaves. **Only the
				 * terminal inside it is capped**, and that distinction is the
				 * whole of this layout's width story: a terminal is measured in
				 * columns and stops gaining from more of them, while the flag
				 * controls are a form and use every column they are given. Capping
				 * the column narrowed both, and the configure canvas came out
				 * looking cut off rather than composed. See `TerminalCanvas`.
				 */}
				<div className={"flex min-h-0 min-w-0 flex-1 flex-col"}>
					{/*
					 * The narrow layout's pinned band, and it holds the command
					 * and nothing else.
					 *
					 * It used to be the whole rail — packages, the command, the
					 * flag summary, the artifacts — which on a phone was more
					 * than half the viewport, leaving the terminal a four-line
					 * window at the bottom. The command is the one thing that has
					 * to stay put, because it is what every control on the other
					 * side is editing; the rest reads perfectly well from the
					 * scroll region, and is there, under the canvas.
					 */}
					<div className={"shrink-0 border-b border-terminal-line px-4 py-3 lg:hidden"}>
						<CommandBlock />
					</div>

					<ModeTabs mode={mode} />

					{/*
					 * The one scrollable region. Everything above it and below it
					 * is pinned, and nothing inside it scrolls independently
					 * except the terminal's own screen and the artifact list past
					 * ten rows — both of which are scrolling their own content
					 * rather than the page.
					 *
					 * `relative` is what the hidden terminal is positioned
					 * against, and it has to be this element: the width it takes
					 * from here is the width `wterm` fits its columns to. See
					 * `features/runner/terminal-canvas.tsx`.
					 *
					 * A flex column as well as a scroll container, which is what
					 * lets the terminal fill the room rather than guess at it: it
					 * is the `flex-1` child, so it takes whatever is left after
					 * the things below it, and what is left is measured rather
					 * than assumed.
					 *
					 */}
					<div
						className={
							"relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 lg:px-6 lg:py-6 short:flex-none short:overflow-visible"
						}
					>
						<TerminalCanvas isHidden={mode !== "run"} />
						{children}

						{/*
						 * The rest of the rail, after the canvas, on a narrow
						 * screen only. Artifacts are here rather than in the
						 * child routes so that the whole of the rail's content
						 * stays in one order and one place.
						 *
						 * `shrink-0` so it keeps its natural height and scrolls
						 * off the bottom, rather than being compressed to fit
						 * beside a terminal that is trying to fill the same box.
						 */}
						<div className={"mt-6 shrink-0 lg:hidden"}>
							<WorkspaceDetails />
						</div>
					</div>

					<RunBar isBlocked={isBlocked} onRun={onRun} />
				</div>
			</div>
		</div>
	);
}
