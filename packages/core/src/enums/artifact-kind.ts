import type { ValueOf } from "../types/value-of.js";

/** What a bundle run wrote to the output directory. */
export const ArtifactKind = {
	Archive: "archive",
	Directory: "directory",
} as const;

export type ArtifactKind = ValueOf<typeof ArtifactKind>;
