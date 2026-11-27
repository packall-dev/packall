import { MessageSquareText, ThumbsDown, ThumbsUp } from "lucide-react";

import { useState } from "react";

import { track } from "@/lib/analytics";
import { newIssueUrl } from "@/lib/new-issue-url";

/** A reader's answer to whether a page helped. */
const Opinion = {
	Helpful: "helpful",
	NotHelpful: "not-helpful",
} as const;

type Opinion = (typeof Opinion)[keyof typeof Opinion];

const linkClassName =
	"inline-flex items-center gap-2 text-sm text-fd-muted-foreground transition-colors hover:text-fd-accent-foreground";

type Props = {
	title: string;
	/** The page's canonical path, which the count is recorded against. */
	path: string;
};

export function PageFeedback(props: Props) {
	const { title, path } = props;
	const [opinion, setOpinion] = useState<Opinion>();

	const answer = (value: Opinion) => {
		setOpinion(value);
		track("docs-feedback", { opinion: value, page: path });
	};

	return (
		<div className={"mt-4 flex flex-col items-start gap-2"}>
			{opinion === undefined ? (
				<div className={"flex items-center gap-1 text-sm text-fd-muted-foreground"}>
					<span className={"me-1"}>Was this page helpful?</span>
					<button
						aria-label={"Yes"}
						className={`${linkClassName} rounded-md p-1`}
						type={"button"}
						onClick={() => answer(Opinion.Helpful)}
					>
						<ThumbsUp aria-hidden className={"size-4"} />
					</button>
					<button
						aria-label={"No"}
						className={`${linkClassName} rounded-md p-1`}
						type={"button"}
						onClick={() => answer(Opinion.NotHelpful)}
					>
						<ThumbsDown aria-hidden className={"size-4"} />
					</button>
				</div>
			) : (
				<p className={"text-sm text-fd-muted-foreground"} role={"status"}>
					Thanks for telling us.
				</p>
			)}
			<a
				className={linkClassName}
				href={newIssueUrl({ template: "docs", title: `Docs: ${title}` })}
				rel={"noreferrer"}
				target={"_blank"}
			>
				<MessageSquareText aria-hidden className={"size-4"} />
				Feedback
			</a>
		</div>
	);
}
