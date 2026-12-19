import { expect, it } from "vitest";

import { defaultValues } from "../src/features/runner/command";
import { fromSearch, isStaleAddress, toSearchString } from "../src/features/runner/share";

const command = toSearchString(fromSearch({ retries: "2" }));

it.each([
	["the same command", "/run", "?retries=2", false],
	["an older command", "/run/configure", "?retries=3", true],
	["no command", "/run", "", true],
	["an unknown parameter", "/run", "?retries=2&bogus=1", true],
	["a page the reader is leaving for", "/docs/guides/ci", "", false],
	["a path that only starts alike", "/running", "", false],
])("checks an address holding %s", (_, pathname, searchStr, expected) => {
	expect(isStaleAddress({ pathname, searchStr }, command)).toBe(expected);
});

it("rewrites an address that names a registry, and not a command that has one", () => {
	const registry = ["https://npm.example.test"];
	const withRegistry = toSearchString({ specs: [], values: { ...defaultValues, registry } });

	expect
		.soft(
			isStaleAddress(
				{ pathname: "/run", searchStr: `?registry=${registry[0]}` },
				withRegistry,
			),
		)
		.toBe(true);
	expect.soft(isStaleAddress({ pathname: "/run", searchStr: "" }, withRegistry)).toBe(false);
});
