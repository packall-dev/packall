/**
 * The union of an object's value types.
 *
 * The companion to the `as const` object-enum pattern used throughout this
 * package: the object is the value, `ValueOf<typeof X>` is the type, and the two
 * share one name.
 */
export type ValueOf<T> = T[keyof T];
