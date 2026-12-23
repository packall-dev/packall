import { FlaskConical } from "lucide-react";

import { cn } from "@/ui/lib/utils";

type Props = {
	className?: string;
};

export function ExperimentalMark(props: Props) {
	const { className } = props;

	return (
		<span
			aria-label={"Experimental"}
			role={"img"}
			title={"Experimental"}
			className={cn("inline-flex align-middle text-(--terminal-warning)", className)}
		>
			<FlaskConical aria-hidden className={"size-3.5"} strokeWidth={2} />
		</span>
	);
}
