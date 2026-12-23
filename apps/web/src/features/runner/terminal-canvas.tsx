import { CommandTerminal } from "./terminal";
import { useWorkspace } from "./workspace";

type Props = {
	isHidden: boolean;
};

export function TerminalCanvas(props: Props) {
	const { isHidden } = props;

	const { artifacts, files, request } = useWorkspace();

	return (
		/* Hidden rather than unmounted, because unmounting disposes the session with its
		   filesystem, attached files and output.

		   Hidden without `display: none`, because `wterm` fits itself with a `ResizeObserver`
		   and would reflow its buffer to one column. `absolute` frees the space for the other
		   canvas, and `inset` keeps the width, which is what the fit reads. The positioned
		   ancestor is the scroll region in `layouts/runner`, and the insets match its padding.

		   Capped at `max-w-4xl` here rather than on the canvas column, so the flag controls keep
		   every column they are given. `packall` wraps its output at about seventy-five columns,
		   and 56rem is near a hundred at this font.

		   `min-h-72` belongs on this element, not on the terminal inside it. Otherwise this flex
		   item computes shorter than its child, and on a phone the terminal draws over the
		   sections below.

		   On a `short:` viewport the region has no height to fill, so this takes the viewport
		   less the region's padding. Without it the terminal grows with its scrollback and
		   pushes the prompt off the screen. */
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
				className={"h-full"}
				artifacts={artifacts}
				files={files}
				request={request}
			/>
		</div>
	);
}
