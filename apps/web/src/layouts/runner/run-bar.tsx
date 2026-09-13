import { WorkspaceActions } from "@/features/runner";

type Props = {
	isBlocked: boolean;
	onRun: () => void;
};

export function RunBar(props: Props) {
	const { isBlocked, onRun } = props;

	// The bottom padding clears `safe-area-inset-bottom`, where a phone draws its
	// home indicator over anything underneath.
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
