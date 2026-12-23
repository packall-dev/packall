import { expect } from "vitest";

/** Narrows a possibly absent value, and fails the test at the assertion when it is absent. */
export const defined = <T>(value: T | null | undefined): T => {
	expect(value).not.toBeNull();
	expect(value).toBeDefined();
	if (value === null || value === undefined) throw new Error("expected a defined value");
	return value;
};
