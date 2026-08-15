/**
 * Narrows an unknown value to a plain object.
 *
 * The entry point for reading anything the tool does not control — lockfiles,
 * package.json files, registry responses — without reaching for a cast.
 */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);
