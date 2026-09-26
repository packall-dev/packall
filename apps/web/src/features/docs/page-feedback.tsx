import { MessageSquareText } from "lucide-react";

import { newIssueUrl } from "@/configs/app.config";

type Props = {
	title: string;
};

/** A link to a new docs issue, titled after the page it was opened from. */
export function PageFeedback(props: Props) {
	const { title } = props;

	return (
		<a
			className={
				"mt-4 inline-flex items-center gap-2 text-sm text-fd-muted-foreground transition-colors hover:text-fd-accent-foreground"
			}
			href={newIssueUrl({ template: "docs", title: `Docs: ${title}` })}
			rel={"noreferrer"}
			target={"_blank"}
		>
			<MessageSquareText aria-hidden className={"size-4"} />
			Feedback
		</a>
	);
}
