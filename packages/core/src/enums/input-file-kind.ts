import type { ValueOf } from "../types/value-of.js";

/** Which of the two shapes a `--file` input turned out to be. */
export const InputFileKind = {
	/** Bundle everything a package.json depends on. */
	PackageJson: "package.json",
	/** Bundle the exact versions a lockfile pins. */
	Lockfile: "lockfile",
} as const;

export type InputFileKind = ValueOf<typeof InputFileKind>;
