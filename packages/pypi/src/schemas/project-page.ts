import * as Schema from "effect/Schema";

import { OptionalStringRecordSchema, tolerant } from "@packall/core";

/**
 * One file a PEP 691 page lists.
 *
 * `filename` and `url` are required, since without them there is nothing to
 * name or download, and an entry missing either is dropped. `hashes` keeps
 * only its string-valued digests.
 */
const ProjectFileSchema = Schema.Struct({
	filename: Schema.NonEmptyString,
	url: Schema.NonEmptyString,
	hashes: tolerant(OptionalStringRecordSchema),
});

/**
 * The envelope of a PEP 691 project page.
 *
 * `files` stops at `unknown` so each entry is narrowed on its own: one
 * unreadable file must not cost the project every other file.
 */
const ProjectPageSchema = Schema.Struct({
	meta: Schema.Struct({ "api-version": Schema.String }),
	name: Schema.NonEmptyString,
	files: Schema.Array(Schema.Unknown),
});

export const decodeProjectFile = Schema.decodeUnknownOption(ProjectFileSchema);
export const decodeProjectPage = Schema.decodeUnknownOption(ProjectPageSchema);
