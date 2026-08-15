/**
 * The shape of a registry response.
 *
 * Tolerant on purpose: registries differ in which optional fields they emit,
 * and a bundler that rejects unfamiliar metadata is useless against exactly
 * the private registries it exists to serve. What these schemas add over that
 * tolerance is where it stops — a manifest with no tarball URL is not a
 * manifest, however well-formed the rest of it looks.
 *
 * Declared as Effect Schema rather than a ladder of `typeof` checks so the
 * shape is stated in one place and read as one thing. Nothing here is a cast:
 * `decodeUnknownOption` takes `unknown` and hands back a narrowed value or
 * nothing at all.
 */

import * as Schema from "effect/Schema";

import {
	OptionalFlagRecordOrAbsentSchema,
	OptionalStringArraySchema,
	OptionalStringRecordSchema,
	tolerant,
} from "@packall/core";

/**
 * Where the tarball lives and how to prove it arrived intact.
 *
 * `tarball` is the one required field in the whole file. Without a URL there
 * is nothing to download, so the entry is unusable and the version is dropped.
 */
export const DistSchema = Schema.Struct({
	tarball: Schema.NonEmptyString,
	integrity: tolerant(Schema.String),
	shasum: tolerant(Schema.String),
	unpackedSize: tolerant(Schema.Number),
	fileCount: tolerant(Schema.Number),
});

/**
 * One published version.
 *
 * `name` and `version` are optional here even though every real packument
 * carries them: the packument already keys versions by their version string
 * and is fetched by name, so both have a better source than the entry itself.
 */
export const ManifestSchema = Schema.Struct({
	name: tolerant(Schema.String),
	version: tolerant(Schema.String),
	dependencies: tolerant(OptionalStringRecordSchema),
	optionalDependencies: tolerant(OptionalStringRecordSchema),
	peerDependencies: tolerant(OptionalStringRecordSchema),
	peerDependenciesMeta: tolerant(OptionalFlagRecordOrAbsentSchema),
	devDependencies: tolerant(OptionalStringRecordSchema),
	os: tolerant(OptionalStringArraySchema),
	cpu: tolerant(OptionalStringArraySchema),
	libc: tolerant(OptionalStringArraySchema),
	deprecated: tolerant(Schema.String),
	dist: DistSchema,
});

/**
 * The envelope.
 *
 * `versions` stops at `unknown` so each entry can be narrowed separately,
 * which is the whole point: a single unusable version — a broken entry, a
 * shape from a registry extension — must not cost the caller every other
 * version of the package.
 */
export const PackumentSchema = Schema.Struct({
	name: tolerant(Schema.String),
	"dist-tags": tolerant(OptionalStringRecordSchema),
	versions: Schema.Record(Schema.String, Schema.Unknown),
});

export const decodeManifest = Schema.decodeUnknownOption(ManifestSchema);
export const decodePackument = Schema.decodeUnknownOption(PackumentSchema);
