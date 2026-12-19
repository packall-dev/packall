import { expect, it } from "vitest";

import { exitStep } from "../src/features/runner/terminal-exit";

/** Whether the last of `keys` leaves the terminal. */
const leaves = (keys: ReadonlyArray<string>): boolean => {
	let step = { isArmed: false, isLeaving: false };
	for (const key of keys) step = exitStep(step.isArmed, key);

	return step.isLeaving;
};

it.each([
	[["Escape", "Tab"], true],
	[["Escape", "Shift", "Tab"], true],
	[["Escape", "Escape", "Tab"], true],
	[["Tab"], false],
	[["Shift", "Tab"], false],
	[["Escape"], false],
	[["Escape", "l", "Tab"], false],
	[["Escape", "ArrowUp", "Tab"], false],
])("%j leaves the terminal: %s", (keys, expected) => {
	expect(leaves(keys)).toBe(expected);
});
