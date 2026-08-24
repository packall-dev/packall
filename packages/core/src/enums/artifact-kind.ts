import type { ValueOf } from "../types/value-of.js";

/** What a bundle run wrote to the output directory. */
export const ArtifactKind = {
	Archive: "archive",
	Directory: "directory",
	/**
	 * A loose file that is not an archive — the manifest and the import guide,
	 * which `dir` and `flat` write beside the tarballs rather than sealing
	 * inside one.
	 */
	File: "file",
} as const;

export type ArtifactKind = ValueOf<typeof ArtifactKind>;
