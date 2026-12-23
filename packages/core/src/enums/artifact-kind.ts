import type { ValueOf } from "../types/value-of.js";

export const ArtifactKind = {
	Archive: "archive",
	Directory: "directory",
	/**
	 * A loose file that is not an archive: the manifest and the import guide, which `dir` and
	 * `flat` write beside the packages.
	 */
	File: "file",
} as const;

export type ArtifactKind = ValueOf<typeof ArtifactKind>;
