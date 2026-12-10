import type { ValueOf } from "../types/value-of.js";

/** Which of the two shapes a `--file` input turned out to be. */
export const InputFileKind = {
	/** Bundle everything a manifest, such as a package.json, depends on. */
	Manifest: "manifest",
	/** Bundle the exact versions a lockfile pins. */
	Lockfile: "lockfile",
} as const;

export type InputFileKind = ValueOf<typeof InputFileKind>;
