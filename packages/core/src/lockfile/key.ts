/** The key of a package in `LockedTree.packages`. */
export const lockedKey = (name: string, version: string): string => `${name}@${version}`;
