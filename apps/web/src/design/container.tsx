import type { PropsWithChildren } from "react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
};

export function Container(props: PropsWithChildren<Props>) {
	const { className, children } = props;

	// `w-full` is load-bearing. The page sits in a column flex container, and an
	// item with an `auto` cross-axis margin — `mx-auto` — does not stretch, so
	// without it every section sizes to its own content.
	return <div className={cn("mx-auto w-full max-w-5xl px-6", className)}>{children}</div>;
}
