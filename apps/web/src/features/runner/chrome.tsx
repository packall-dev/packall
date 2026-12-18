import type { LucideIcon } from "lucide-react";
import { ChevronDown } from "lucide-react";

import type { PropsWithChildren, ReactNode } from "react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
	/** Drawn before the name, in the accent. What the region is *of*. */
	icon?: LucideIcon;
	/** Sits right after the name, outside the heading, such as a marker with its own tooltip. */
	adornment?: ReactNode;
	/** Sits at the far end of the rule — a count, or a pair of buttons. */
	trailing?: ReactNode;
	level?: 2 | 3;
	/** Makes the name a button that shows and hides the region `controls` names, with a chevron for the icon. */
	disclosure?: { isOpen: boolean; controls: string; onToggle: () => void };
};

const iconClassName = "size-[1.5cap] shrink-0 translate-y-[0.25cap] text-terminal-accent";

export function SectionLabel(props: PropsWithChildren<Props>) {
	const { className, icon: Icon, adornment, trailing, level = 2, disclosure, children } = props;

	const Heading = level === 2 ? "h2" : "h3";
	const icon = Icon === undefined ? null : <Icon aria-hidden className={iconClassName} />;

	return (
		<div className={cn("flex items-center gap-3", className)}>
			{/*
			 * The icon's drawing is 1.25 capitals tall, centred on the capitals beside
			 * it. Lucide draws in 20 of its 24 units, so the box is 1.5 capitals tall.
			 * It stands on the baseline and is lowered by the padding under the
			 * drawing plus the drawing's overhang below the baseline, 0.25 capital.
			 * Centring it on the line would set it lower, because the line leaves room
			 * for descenders the label never has.
			 */}
			<Heading
				className={
					"flex shrink-0 items-baseline gap-2 font-mono text-xs tracking-widest text-terminal-dim uppercase"
				}
			>
				{disclosure === undefined ? (
					<>
						{icon}
						{children}
					</>
				) : (
					<button
						aria-controls={disclosure.controls}
						aria-expanded={disclosure.isOpen}
						className={
							// The padding makes a 44px target on a touch screen, and the
							// margin keeps it from moving the label.
							"-mx-1 -my-3.5 flex items-baseline gap-2 rounded-sm px-1 py-3.5 tracking-widest uppercase outline-none lg:-my-2 lg:py-2 " +
							"hover:text-terminal-ink focus-visible:text-terminal-ink focus-visible:ring-2 focus-visible:ring-terminal-accent"
						}
						type={"button"}
						onClick={disclosure.onToggle}
					>
						<ChevronDown
							aria-hidden
							className={cn(
								iconClassName,
								"transition-transform motion-reduce:transition-none",
								!disclosure.isOpen && "-rotate-90",
							)}
						/>
						{children}
					</button>
				)}
			</Heading>
			{adornment === undefined ? null : (
				<div className={"-ml-3 flex shrink-0 items-center"}>{adornment}</div>
			)}

			{/* The rule fills whatever the label and the trailing content leave. */}
			<span aria-hidden className={"h-px min-w-4 flex-1 bg-terminal-line"} />

			{trailing === undefined ? null : (
				<div className={"flex shrink-0 items-center gap-1"}>{trailing}</div>
			)}
		</div>
	);
}
