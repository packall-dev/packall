import { expect } from "vitest";

/**
 * Narrows a possibly-absent value, failing the test when it is absent.
 *
 * `noUncheckedIndexedAccess` types `array[0]` as `T | undefined`, and `!` is a
 * cast wearing different punctuation. This asserts instead, so a test that
 * indexes past the end fails on the assertion rather than on a TypeError three
 * lines later.
 */
export const defined = <T>(value: T | null | undefined): T => {
	expect(value).not.toBeNull();
	expect(value).toBeDefined();
	if (value === null || value === undefined) throw new Error("expected a defined value");
	return value;
};
