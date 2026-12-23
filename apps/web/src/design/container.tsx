import type { PropsWithChildren } from "react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
};

export function Container(props: PropsWithChildren<Props>) {
	const { className, children } = props;

	// An item with `mx-auto` does not stretch in a column flex container, so without `w-full` every
	// section sizes to its own content.
	return <div className={cn("mx-auto w-full max-w-5xl px-6", className)}>{children}</div>;
}
