import type { LucideIcon } from "lucide-react";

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
};

export function SectionLabel(props: PropsWithChildren<Props>) {
	const { className, icon: Icon, adornment, trailing, children } = props;

	return (
		<div className={cn("flex items-center gap-3", className)}>
			<h2
				className={
					"flex shrink-0 items-center gap-2 font-mono text-xs tracking-widest text-terminal-dim uppercase"
				}
			>
				{Icon === undefined ? null : (
					<Icon aria-hidden className={"size-3.5 text-terminal-accent"} />
				)}
				{children}
			</h2>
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
