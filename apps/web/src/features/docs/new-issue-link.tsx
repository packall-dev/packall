import type { PropsWithChildren } from "react";

import type { IssueTemplate } from "@/lib/new-issue-url";
import { newIssueUrl } from "@/lib/new-issue-url";

type Props = {
	template: IssueTemplate;
};

export function NewIssueLink(props: PropsWithChildren<Props>) {
	const { template, children } = props;

	return (
		<a rel={"noreferrer"} target={"_blank"} href={newIssueUrl({ template })}>
			{children}
		</a>
	);
}
