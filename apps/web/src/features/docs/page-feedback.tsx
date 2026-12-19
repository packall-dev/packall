import { MessageSquareText, ThumbsDown, ThumbsUp } from "lucide-react";

import { useState } from "react";
import type { MouseEvent } from "react";

import { track } from "@/lib/analytics";
import { newIssueUrl } from "@/lib/new-issue-url";

const Opinion = {
	Helpful: "helpful",
	NotHelpful: "not-helpful",
} as const;

type Opinion = (typeof Opinion)[keyof typeof Opinion];

const linkClassName =
	"inline-flex items-center gap-2 text-sm text-fd-muted-foreground transition-colors hover:text-fd-accent-foreground";

/** The answer replaces the focused button, so focus moves to its message. */
function focusOnMount(message: HTMLParagraphElement | null) {
	message?.focus();
}

type Props = {
	title: string;
	path: string;
};

export function PageFeedback(props: Props) {
	const { title, path } = props;
	const [opinion, setOpinion] = useState<Opinion>();

	const answer = (event: MouseEvent, value: Opinion) => {
		// The button is gone before the click reaches the window, where the mobile
		// table of contents would take it for a click outside and close over the answer.
		event.stopPropagation();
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
						onClick={(event) => answer(event, Opinion.Helpful)}
					>
						<ThumbsUp aria-hidden className={"size-4"} />
					</button>
					<button
						aria-label={"No"}
						className={`${linkClassName} rounded-md p-1`}
						type={"button"}
						onClick={(event) => answer(event, Opinion.NotHelpful)}
					>
						<ThumbsDown aria-hidden className={"size-4"} />
					</button>
				</div>
			) : (
				<p
					ref={focusOnMount}
					className={"text-sm text-fd-muted-foreground"}
					role={"status"}
					tabIndex={-1}
				>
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
