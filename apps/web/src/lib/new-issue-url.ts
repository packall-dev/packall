import { appConfig } from "@/configs/app.config";

/** Issue forms under `.github/ISSUE_TEMPLATE/`, keyed by the name the site uses. */
const issueForms = {
	bug: "bug_report.yml",
	docs: "documentation.yml",
	feature: "feature_request.yml",
} as const;

export type IssueTemplate = keyof typeof issueForms;

type NewIssue = {
	readonly template?: IssueTemplate;
	readonly title?: string;
};

/** A link to a new GitHub issue with the form selected and the title filled in. */
export const newIssueUrl = (issue: NewIssue = {}): string => {
	const params = new URLSearchParams();
	if (issue.template !== undefined) params.set("template", issueForms[issue.template]);
	if (issue.title !== undefined) params.set("title", issue.title);

	const query = params.toString();
	return `${appConfig.source.url}/issues/new${query === "" ? "" : `?${query}`}`;
};
