/**
 * The terminal, in the place the workspace keeps it.
 *
 * **Hidden rather than unmounted** when the other canvas is showing, and that
 * is the whole reason this is a component rather than a line in the route.
 * Unmounting disposes the session, which takes the filesystem, the attached
 * files and every line of output with it — so going to look at a flag would
 * cost you the run you were looking at the results of.
 *
 * **Hidden without `display: none`**, and the difference is the whole of this
 * file. `wterm` fits itself with a `ResizeObserver`, and a display-none element
 * reports a content box of zero — so the observer fired with 0×0, computed
 * `max(1, 0)` columns, and reflowed the buffer to **one character wide**. Coming
 * back resizes it to the right number again, but a buffer is rewrapped in
 * place: the lines that were folded into single columns stay folded, so every
 * run made before the trip to the flags came back as a vertical stripe of
 * letters.
 *
 * So it is taken out of the flow instead of out of the layout. `absolute` frees
 * the space for the other canvas, `inset` keeps it the size of the canvas it is
 * standing in — the horizontal half of that is what the fit reads — and
 * `invisible` plus `pointer-events-none` keep it from being seen, clicked or
 * tabbed into. It needs a positioned ancestor, which is the scroll region in
 * `layouts/runner`, and the insets match that region's padding so the width is
 * the same hidden as shown. Height may differ between the two, and that is
 * harmless: rows do not rewrap a buffer, only columns do.
 *
 * **Capped in width and only in width**, at `max-w-4xl`, because the cap is
 * really in columns rather than pixels: `packall` wraps its own output at about
 * seventy-five, so past roughly a hundred the extra width is blank screen to the
 * right of every line. 56rem lands near a hundred at this font — wide enough
 * that nothing the CLI prints has to wrap, and not so wide that the output is a
 * stripe down one side of it. The cap is here rather than on the canvas column
 * so that it applies to the terminal and not to the flag controls, which are a
 * form and use every column they are given. Both insets carry it, so the width
 * is identical hidden or shown and switching canvases costs no refit.
 *
 * **The screen fills the canvas rather than claiming a fraction of the
 * viewport.** It used to be `55dvh`, rising to `62dvh` on a wide screen, which
 * is a guess at how much room there would be — and a guess that was wrong in
 * both directions at once, leaving a band of dead space under the terminal on a
 * laptop while still overflowing a short window. `flex-1` against the region's
 * own height is not a guess. `min-h-72` is the floor for the case the flex
 * calculation cannot help with: a viewport short enough that an honest share of
 * it is too few rows to read.
 *
 * **The floor belongs on this element and not on the screen inside it.** With
 * `min-height` on the terminal, the flex item was free to compute shorter than
 * its own child and did — so on a phone, where the sections below the canvas
 * compete for the same column, the terminal overflowed its box and drew on top
 * of the packages and the flag summary. A minimum on the flex item is a
 * minimum the layout has to honour.
 */

import { CommandTerminal } from "./terminal";
import { useWorkspace } from "./workspace";

type Props = {
	isHidden: boolean;
};

export function TerminalCanvas(props: Props) {
	const { isHidden } = props;

	const { artifacts, files, request } = useWorkspace();

	return (
		<div
			aria-hidden={isHidden}
			className={
				isHidden
					? "pointer-events-none invisible absolute inset-4 max-w-4xl lg:inset-6"
					: "flex min-h-72 w-full max-w-4xl flex-1 flex-col"
			}
			inert={isHidden}
		>
			<CommandTerminal
				artifacts={artifacts}
				className={"h-full"}
				files={files}
				request={request}
			/>
		</div>
	);
}
