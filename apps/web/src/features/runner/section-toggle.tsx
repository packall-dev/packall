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

/** The heading of a section that collapses, a bar that toggles it wherever it is pressed. */
export function SectionToggle(props: PropsWithChildren<Props>) {
	const { isOpen, controls, count, onToggle, children } = props;

	return (
		<h3>
			<button
				aria-controls={controls}
				aria-expanded={isOpen}
				className={
					// The padding makes a 44px target on a touch screen.
					"group/section flex w-full items-baseline gap-2 rounded-t-sm border-b border-terminal-line bg-terminal-raised px-2.5 py-3.5 text-left font-mono text-xs text-terminal-ink lg:py-2 " +
					"transition-colors outline-none hover:bg-terminal-line/60 focus-visible:ring-2 focus-visible:ring-terminal-accent focus-visible:ring-inset motion-reduce:transition-none"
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
					className={"min-w-0 flex-1 font-medium tracking-widest wrap-anywhere uppercase"}
				>
					{children}
				</span>
				<span
					className={cn(
						"shrink-0",
						// Dim text is too faint on the hovered bar in the light theme.
						count === 0
							? "text-terminal-dim group-hover/section:text-terminal-ink"
							: "font-medium",
					)}
				>
					{`${String(count)} set`}
				</span>
			</button>
		</h3>
	);
}
