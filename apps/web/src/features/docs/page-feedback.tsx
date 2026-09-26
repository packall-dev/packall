import { MessageSquareText } from "lucide-react";

import { newIssueUrl } from "@/lib/new-issue-url";

type Props = {
	title: string;
};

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
