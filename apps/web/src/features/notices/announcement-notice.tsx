import { ArrowUpRight, X } from "lucide-react";

import { allowFocusUntilBlur } from "@/lib/focus";
import { cn } from "@/ui/lib/utils";
import { useAnnouncement } from "./use-announcement";

type Props = {
	/**
	 * `card` fits a page gutter and `row` sits under a header. A layout that
	 * renders both picks one by width, through `className`.
	 */
	variant: "card" | "row";
	className?: string;
};

/**
 * Moves focus off the dismiss button before it unmounts: to the main landmark,
 * or to the document when the page has none.
 */
function focusAfterDismissal() {
	const main = document.querySelector<HTMLElement>("#content, main");
	if (!main) {
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
		return;
	}
	allowFocusUntilBlur(main);
	main.focus({ preventScroll: true });
}

export function AnnouncementNotice(props: Props) {
	const { variant, className } = props;

	const current = useAnnouncement();

	if (!current) return null;

	const { announcement, onDismiss } = current;
	const isCard = variant === "card";

	function handleDismiss() {
		onDismiss();
		focusAfterDismissal();
	}

	return (
		<aside
			aria-label={"Announcement"}
			className={cn(
				"border-terminal-line text-sm text-terminal-ink",
				isCard
					? "relative flex flex-col gap-3 rounded-lg border border-l-4 border-l-terminal-info bg-terminal-surface p-4 shadow-sm"
					: "flex items-center gap-3 rounded-lg border border-l-4 border-l-terminal-info bg-terminal-raised py-1 pr-1 pl-3",
				className,
			)}
		>
			<div
				className={cn(
					"min-w-0 flex-1",
					isCard ? "pr-8" : "flex flex-wrap items-center gap-x-3 gap-y-1 py-1",
				)}
			>
				<p className={"text-pretty"}>{announcement.description}</p>
				<a
					className={cn(
						"inline-flex items-center gap-1 rounded font-medium text-terminal-info underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none",
						isCard && "mt-2",
					)}
					href={announcement.destination.href}
				>
					{announcement.destination.label}
					<ArrowUpRight aria-hidden className={"size-4"} />
				</a>
			</div>
			<button
				aria-label={"Dismiss announcement"}
				className={cn(
					"inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-terminal-dim transition-colors hover:bg-terminal-raised hover:text-terminal-ink focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:outline-none pointer-coarse:size-11",
					isCard && "absolute top-2 right-2",
				)}
				type={"button"}
				onClick={handleDismiss}
			>
				<X aria-hidden className={"size-4"} />
			</button>
		</aside>
	);
}
