/**
 * The page's measure.
 *
 * `w-full` here is load-bearing rather than decorative, and it is the same line
 * of the flexbox spec that bit `/run`: an item with an `auto` cross-axis margin
 * does not stretch. These layouts put a column flex container around the page
 * and `mx-auto` is exactly that margin, so without a definite width every
 * section would size to its own content — and a transcript is wider than a
 * paragraph.
 */

import type { PropsWithChildren } from "react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
};

export function Container(props: PropsWithChildren<Props>) {
	const { className, children } = props;

	return <div className={cn("mx-auto w-full max-w-5xl px-6", className)}>{children}</div>;
}
