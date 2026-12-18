import { CommandTerminal } from "./terminal";
import { useWorkspace } from "./workspace";

type Props = {
	isHidden: boolean;
};

export function TerminalCanvas(props: Props) {
	const { isHidden } = props;

	const { artifacts, files, request } = useWorkspace();

	return (
		/*
		 * **Hidden rather than unmounted**, because unmounting disposes the session
		 * and takes the filesystem, the attached files and the output with it.
		 *
		 * **Hidden without `display: none`.** `wterm` fits itself with a
		 * `ResizeObserver`, and a display-none element reports a content box of
		 * zero — so the buffer reflowed to one column wide, and a buffer is
		 * rewrapped in place: every earlier run came back as a vertical stripe of
		 * letters. So it is taken out of the flow instead. `absolute` frees the
		 * space for the other canvas, and `inset` keeps it the width of the canvas
		 * it stands in, which is what the fit reads. The positioned ancestor is
		 * the scroll region in `layouts/runner`, and the insets match its padding so
		 * the width is the same hidden as shown. Height may differ, which is
		 * harmless: rows do not rewrap a buffer, only columns do.
		 *
		 * **Capped in width only**, at `max-w-4xl` on both branches. `packall`
		 * wraps its own output at about seventy-five columns, and 56rem is near a
		 * hundred at this font. The cap is here rather than on the canvas column so
		 * the flag controls, a form, keep every column they are given.
		 *
		 * **`min-h-72` belongs on this element, not on the terminal inside it.**
		 * With the minimum on the terminal, this flex item computed shorter than
		 * its own child, and on a phone the terminal drew over the sections below
		 * the canvas. A minimum on the flex item is one the layout has to honour.
		 *
		 * On a `short:` viewport the region around it has no height to fill, so
		 * this takes its own: the viewport less the region's padding. Without
		 * it the terminal grows with its scrollback and pushes the prompt off
		 * the screen.
		 */
		<div
			aria-hidden={isHidden}
			className={
				isHidden
					? "pointer-events-none invisible absolute inset-4 max-w-4xl lg:inset-6"
					: "flex min-h-72 w-full max-w-4xl flex-1 flex-col short:h-[calc(100dvh-3rem)] short:flex-none"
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
