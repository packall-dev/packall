/**
 * The type of an `as const` object used as an enum: `ValueOf<typeof X>` is the union of its values.
 */
export type ValueOf<T> = T[keyof T];
