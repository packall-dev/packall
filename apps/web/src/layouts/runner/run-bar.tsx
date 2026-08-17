/**
 * The action bar at the foot of a narrow screen.
 *
 * Below the large breakpoint only, and it holds the *same* actions the rail
 * holds on a wide one — the rail's copy is hidden here rather than duplicated.
 * There is only one place to press Run at any width, and on a phone that place
 * is under the canvas rather than above it: the rail is a band across the top
 * there, so actions left in it sat between the command and the output they act
 * on and pushed the terminal off the screen.
 *
 * `safe-area-inset-bottom` because on a phone the bottom of the viewport is
 * where the home indicator is, and a primary action underneath it is a primary
 * action you cannot press.
 */

import { WorkspaceActions } from "@/features/runner";

type Props = {
	isBlocked: boolean;
	onRun: () => void;
};

export function RunBar(props: Props) {
	const { isBlocked, onRun } = props;

	return (
		<div
			className={
				"shrink-0 border-t border-terminal-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden"
			}
		>
			<WorkspaceActions isBlocked={isBlocked} onRun={onRun} />
		</div>
	);
}
