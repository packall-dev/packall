import { ChevronDown } from "lucide-react";

import type { PropsWithChildren } from "react";

import { cn } from "@/ui/lib/utils";

type Props = {
	isOpen: boolean;
	/** The id of the region this shows and hides. */
	controls: string;
	/** How many of the section's flags are set. */
	count: number;
	onToggle: () => void;
};

/** The heading of a section that collapses, which toggles it wherever its line is pressed. */
export function SectionToggle(props: PropsWithChildren<Props>) {
	const { isOpen, controls, count, onToggle, children } = props;

	return (
		<h3>
			<button
				aria-controls={controls}
				aria-expanded={isOpen}
				className={
					// The padding makes a 44px target below the desktop width.
					"group/section flex w-full items-baseline gap-2 rounded-sm py-3.5 text-left font-mono text-xs text-terminal-dim lg:py-1.5 " +
					"outline-none focus-visible:ring-2 focus-visible:ring-terminal-accent"
				}
				type={"button"}
				onClick={onToggle}
			>
				{/* The icon's drawing is centred on the capitals, as in SectionLabel. */}
				<ChevronDown
					aria-hidden
					className={cn(
						"size-[1.5cap] shrink-0 translate-y-[0.25cap] text-terminal-accent transition-transform motion-reduce:transition-none",
						!isOpen && "-rotate-90",
					)}
				/>
				<span
					className={
						"min-w-0 font-semibold tracking-widest wrap-anywhere text-terminal-ink uppercase group-hover/section:text-terminal-accent"
					}
				>
					{children}
				</span>
				<span
					aria-hidden
					className={"mx-1 h-px min-w-4 flex-1 self-center bg-terminal-line"}
				/>
				<span className={"shrink-0"}>{`${String(count)} set`}</span>
			</button>
		</h3>
	);
}
