import * as Schema from "effect/Schema";

import { OptionalStringRecordSchema, StringRecordSchema, tolerant } from "@packall/core";

/** Whether a file has a PEP 658 sidecar: `true`, or the sidecar's hashes. */
const SidecarSchema = Schema.Union([Schema.Boolean, StringRecordSchema]);

/**
 * One file a PEP 691 page lists.
 *
 * `filename` and `url` are required, since without them there is nothing to
 * name or download, and an entry missing either is dropped. `hashes` keeps
 * only its string-valued digests. `yanked` is `true` or the reason,
 * `dist-info-metadata` is the older name PEP 714 gives `core-metadata`, and
 * `size` is PEP 700's length of the file in bytes, and `requires-python` the
 * PEP 440 specifier of the interpreters the file installs on. Any of these
 * that is malformed reads as absent.
 */
const ProjectFileSchema = Schema.Struct({
	filename: Schema.NonEmptyString,
	url: Schema.NonEmptyString,
	hashes: tolerant(OptionalStringRecordSchema),
	yanked: tolerant(Schema.Union([Schema.Boolean, Schema.String])),
	size: tolerant(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
	"requires-python": tolerant(Schema.String),
	"core-metadata": tolerant(SidecarSchema),
	"dist-info-metadata": tolerant(SidecarSchema),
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
