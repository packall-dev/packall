import { FlaskConical } from "lucide-react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
};

/** The beaker that marks an experimental plugin or setting, the same in both places. */
export function ExperimentalMark(props: Props) {
	const { className } = props;

	return (
		<span
			aria-label={"Experimental"}
			className={cn("inline-flex align-middle text-(--terminal-warning)", className)}
			role={"img"}
			title={"Experimental"}
		>
			<FlaskConical aria-hidden className={"size-3.5"} strokeWidth={2} />
		</span>
	);
}
