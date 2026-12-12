import { expect, it } from "vitest";

import { isExperimentalPage } from "../src/features/docs/experimental";

it.each([
	["/docs/pypi/versions/next", true],
	["/docs/pypi/versions/next/api/pypi", true],
	["/docs/pypi/changelog", true],
	["/docs/cli/versions/next/reference/json", false],
	["/docs/npm/versions/next", false],
	["/docs/guides/ecosystems", false],
])("badges %s as experimental: %s", (path, experimental) => {
	expect(isExperimentalPage(path)).toBe(experimental);
});
