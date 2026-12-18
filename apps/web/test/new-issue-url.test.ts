import { expect, it } from "vitest";

import { newIssueUrl } from "@/lib/new-issue-url";

const NEW_ISSUE = "https://github.com/packall-dev/packall/issues/new";

it.each([
	[{}, NEW_ISSUE],
	[{ template: "bug" }, `${NEW_ISSUE}?template=bug_report.yml`],
	[{ template: "docs" }, `${NEW_ISSUE}?template=documentation.yml`],
	[{ template: "feature" }, `${NEW_ISSUE}?template=feature_request.yml`],
	[
		{ template: "bug", title: "Runner: " },
		`${NEW_ISSUE}?template=bug_report.yml&title=Runner%3A+`,
	],
] as const)("links %o to %s", (issue, url) => {
	expect(newIssueUrl(issue)).toBe(url);
});
