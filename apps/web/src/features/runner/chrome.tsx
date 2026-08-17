/**
 * The workspace's furniture: labels, rules and the small type that holds the
 * screen together.
 *
 * A terminal labels a region with a word and a line, not with a heading and a
 * margin — so every section here is `ICON NAME` in the terminal's own font,
 * uppercase and tracked out, with a hairline running to the end of the column.
 * The rule is what makes a region read as a region: without it the labels are
 * just small text and the screen is a list of boxes.
 *
 * The icon is the region's subject rather than decoration — a package for the
 * packages, a terminal for the command line — which is why it is passed in
 * rather than drawn here, and why a region with no obvious subject is allowed
 * to have none.
 */

import type { LucideIcon } from "lucide-react";

import type { PropsWithChildren, ReactNode } from "react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
	/** Drawn before the name, in the accent. What the region is *of*. */
	icon?: LucideIcon;
	/** Sits at the far end of the rule — a count, or a pair of buttons. */
	trailing?: ReactNode;
};

export function SectionLabel(props: PropsWithChildren<Props>) {
	const { className, icon: Icon, trailing, children } = props;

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

			{/* The rule fills whatever the label and the trailing content leave. */}
			<span aria-hidden className={"h-px min-w-4 flex-1 bg-terminal-line"} />

			{trailing === undefined ? null : (
				<div className={"flex shrink-0 items-center gap-1"}>{trailing}</div>
			)}
		</div>
	);
}
