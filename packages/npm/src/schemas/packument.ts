import * as Schema from "effect/Schema";

import {
	OptionalFlagRecordOrAbsentSchema,
	OptionalStringArraySchema,
	OptionalStringRecordSchema,
	tolerant,
} from "@packall/core";

/** `tarball` is the only required field. A version without a URL to download is dropped. */
const DistSchema = Schema.Struct({
	tarball: Schema.NonEmptyString,
	integrity: tolerant(Schema.String),
	shasum: tolerant(Schema.String),
	unpackedSize: tolerant(Schema.Number),
	fileCount: tolerant(Schema.Number),
});

/**
 * `name` and `version` are optional because the packument already keys versions by version and is
 * fetched by name.
 */
const ManifestSchema = Schema.Struct({
	name: tolerant(Schema.String),
	version: tolerant(Schema.String),
	dependencies: tolerant(OptionalStringRecordSchema),
	optionalDependencies: tolerant(OptionalStringRecordSchema),
	peerDependencies: tolerant(OptionalStringRecordSchema),
	peerDependenciesMeta: tolerant(OptionalFlagRecordOrAbsentSchema),
	os: tolerant(OptionalStringArraySchema),
	cpu: tolerant(OptionalStringArraySchema),
	libc: tolerant(OptionalStringArraySchema),
	deprecated: tolerant(Schema.String),
	dist: DistSchema,
});

/**
 * `versions` stops at `unknown` so each entry is narrowed separately, and one unusable version
 * costs only itself.
 */
const PackumentSchema = Schema.Struct({
	name: tolerant(Schema.String),
	"dist-tags": tolerant(OptionalStringRecordSchema),
	versions: Schema.Record(Schema.String, Schema.Unknown),
});

export const decodeManifest = Schema.decodeUnknownOption(ManifestSchema);
export const decodePackument = Schema.decodeUnknownOption(PackumentSchema);
