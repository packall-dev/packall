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
		/* The workspace names its own surface, because the rail's sticky action block paints an
		   opaque background that has to be the same token.

		   One viewport tall in `dvh`, because on a phone `vh` ignores the browser's toolbars.
		   The page itself never scrolls. A preview banner and an announcement are rows of the
		   frame and take their height from the workspace. `overflow-clip` rather than `hidden`,
		   so focus cannot scroll the frame out of line.

		   On a `short:` viewport the rows do not fit, so the frame becomes an ordinary page, and
		   the terminal's region is a viewport tall on its own. */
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
				{/* The rail, mounted from `lg` up.

				    Resizable with the browser's own handle, because the artifact tree indents
				    every level and long names run out of column. `resize` needs an overflow
				    other than `visible`, and the two bounds keep the rail from being dragged to
				    nothing or over the terminal. The canvas takes what is left and refits
				    itself. */}
				<div
					className={
						"hidden shrink-0 border-terminal-line lg:flex lg:w-84 lg:max-w-180 lg:min-w-[18rem] lg:resize-x lg:flex-col lg:overflow-y-auto lg:border-r lg:px-5 lg:py-6 short:lg:sticky short:lg:top-0 short:lg:h-[100dvh] short:lg:self-start"
					}
				>
					<ContextRail onRun={onRun} />
				</div>

				{/* Only the terminal inside the canvas is capped. The flag controls use every
				    column they are given. See `TerminalCanvas`. */}
				<div className={"flex min-h-0 min-w-0 flex-1 flex-col"}>
					{/* The narrow layout's pinned band holds only the command, because every
					    control edits it. The rest of the rail sits in the scroll region under
					    the canvas. */}
					<div className={"shrink-0 border-b border-terminal-line px-4 py-3 lg:hidden"}>
						<CommandBlock />
					</div>

					<ModeTabs mode={mode} />

					{/* The one scrollable region. Only the terminal's own screen and an
					    artifact list past ten rows scroll inside it.

					    `relative`, because the hidden terminal is positioned against it and
					    takes from it the width `wterm` fits to. See
					    `features/runner/terminal-canvas.tsx`. A flex column, so the terminal
					    fills what is left after the things below it. */}
					<div
						className={
							"relative flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 lg:px-6 lg:py-6 short:flex-none short:overflow-visible"
						}
					>
						<TerminalCanvas isHidden={mode !== "run"} />
						{children}

						{/* The rest of the rail, after the canvas, on a narrow screen only.
						    `shrink-0` keeps its natural height, so it scrolls rather than being
						    compressed beside the terminal. */}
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
