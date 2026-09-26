export const appConfig = {
	name: "packall",
	source: {
		url: "https://gitlab.com/yelev/packall",
	},
} as const;

type NewIssue = {
	/** A file name under `.gitlab/issue_templates/`, without the `.md`. */
	readonly template?: "bug" | "docs";
	readonly title?: string;
};

/**
 * A link to a new GitLab issue with the template selected and the title filled in.
 *
 * No description: GitLab lets `issue[description]` replace the template body.
 */
export const newIssueUrl = (issue: NewIssue = {}): string => {
	const params = new URLSearchParams();
	if (issue.template !== undefined) params.set("issuable_template", issue.template);
	if (issue.title !== undefined) params.set("issue[title]", issue.title);

	const query = params.toString();
	return `${appConfig.source.url}/-/issues/new${query === "" ? "" : `?${query}`}`;
};
