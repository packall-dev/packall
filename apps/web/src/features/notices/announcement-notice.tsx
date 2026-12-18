import { ArrowUpRight, X } from "lucide-react";

import { cn } from "@/ui/lib/utils";
import { useAnnouncement } from "./use-announcement";

type Props = {
	/**
	 * `card` sits in a page gutter and `row` runs under a header. A page offers
	 * both and shows one by width, so its own classes go in `className`.
	 */
	variant: "card" | "row";
	className?: string;
};

/**
 * Focus has to land somewhere when the control holding it disappears: on the
 * page's main landmark where there is one, and back at the top of the
 * document otherwise.
 */
function focusAfterDismissal() {
	const main = document.querySelector<HTMLElement>("#content, main");
	if (!main) {
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
		return;
	}
	if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
	main.focus({ preventScroll: true });
}

/** The production announcement, dismissible, or nothing. */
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
					: "flex items-start gap-3 rounded-lg border border-l-4 border-l-terminal-info bg-terminal-raised px-3 py-2",
				className,
			)}
		>
			<div
				className={cn(
					"min-w-0 flex-1",
					isCard ? "pr-8" : "flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5",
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
