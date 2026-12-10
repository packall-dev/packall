import * as Schema from "effect/Schema";

import { StringArraySchema, tolerant } from "@packall/core";

/**
 * One entry of a `uv.lock` dependency list. `version` and `source` are written
 * only where the lock holds several projects of that name, and `extra` names
 * the extras the dependency is asked for with.
 */
const UvDependencySchema = Schema.Struct({
	name: Schema.NonEmptyString,
	version: Schema.optional(Schema.String),
	source: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
	marker: Schema.optional(Schema.String),
	extra: Schema.optional(Schema.Array(Schema.String)),
});

/** One requirement of a workspace root that is not a project, as `[manifest]` records it. */
const UvRequirementSchema = Schema.Struct({
	name: Schema.NonEmptyString,
	specifier: Schema.optional(Schema.String),
	marker: Schema.optional(Schema.String),
	extras: Schema.optional(Schema.Array(Schema.String)),
});

/**
 * A workspace's `[manifest]`: the names of its members, the development
 * groups of a workspace root that is not a project itself, and the
 * requirements `override-dependencies` puts in place of any other.
 */
const UvManifestSchema = Schema.Struct({
	members: Schema.optional(Schema.Array(Schema.String)),
	overrides: Schema.optional(Schema.Array(UvRequirementSchema)),
	"dependency-groups": Schema.optional(
		Schema.Record(Schema.String, Schema.Array(UvRequirementSchema)),
	),
});

const UvDependencyGroupsSchema = Schema.Record(Schema.String, Schema.Array(UvDependencySchema));

/**
 * One `[[package]]` of a `uv.lock`. `source` has one key, which says where the
 * project comes from: `registry`, `editable`, `virtual`, `directory`, `path`,
 * `git` or `url`. A project on disk may have no `version`. Where the lock
 * holds several versions of a project, `resolution-markers` says where each
 * one installs.
 */
const UvPackageSchema = Schema.Struct({
	name: Schema.NonEmptyString,
	version: Schema.optional(Schema.String),
	source: Schema.Record(Schema.String, Schema.Unknown),
	"resolution-markers": Schema.optional(Schema.Array(Schema.String)),
	dependencies: Schema.optional(Schema.Array(UvDependencySchema)),
	"optional-dependencies": Schema.optional(UvDependencyGroupsSchema),
	"dev-dependencies": Schema.optional(UvDependencyGroupsSchema),
});

const UvLockSchema = Schema.Struct({
	version: Schema.Number,
	manifest: Schema.optional(UvManifestSchema),
	package: Schema.optional(Schema.Array(UvPackageSchema)),
});

/** A PEP 751 package's dependency, which names the package it is by any of its keys. */
const PylockDependencySchema = Schema.Struct({
	name: Schema.optional(Schema.String),
	version: Schema.optional(Schema.String),
	marker: Schema.optional(Schema.String),
});

/**
 * One `[[packages]]` of a PEP 751 lock. A package served by an index has a
 * `version` and lists its `wheels` or `sdist`; one from `vcs`, `directory` or
 * `archive` comes from somewhere no index serves.
 */
const PylockPackageSchema = Schema.Struct({
	name: Schema.NonEmptyString,
	version: Schema.optional(Schema.String),
	marker: Schema.optional(Schema.String),
	dependencies: Schema.optional(Schema.Array(PylockDependencySchema)),
	vcs: Schema.optional(Schema.Unknown),
	directory: Schema.optional(Schema.Unknown),
	archive: Schema.optional(Schema.Unknown),
});

const PylockSchema = Schema.Struct({
	"lock-version": Schema.String,
	"created-by": Schema.optional(Schema.String),
	packages: Schema.Array(PylockPackageSchema),
});

/**
 * The parts of a `pyproject.toml` packall reads: its PEP 621 dependencies,
 * extras, `requires-python` and the fields its build backend fills, its PEP 735 development groups, its build
 * requirements, the projects uv takes from somewhere other than an index, and
 * whether Poetry declares its dependencies. A group holds requirements and
 * `{ include-group = "…" }` tables, kept unread.
 */
const PyprojectSchema = Schema.Struct({
	project: tolerant(
		Schema.Struct({
			name: tolerant(Schema.String),
			dependencies: tolerant(StringArraySchema),
			"optional-dependencies": tolerant(Schema.Record(Schema.String, StringArraySchema)),
			"requires-python": tolerant(Schema.String),
			dynamic: tolerant(StringArraySchema),
		}),
	),
	"dependency-groups": tolerant(Schema.Record(Schema.String, StringArraySchema)),
	"build-system": tolerant(Schema.Struct({ requires: tolerant(StringArraySchema) })),
	tool: tolerant(
		Schema.Struct({
			uv: tolerant(
				Schema.Struct({ sources: tolerant(Schema.Record(Schema.String, Schema.Unknown)) }),
			),
			poetry: tolerant(
				Schema.Struct({
					dependencies: tolerant(Schema.Record(Schema.String, Schema.Unknown)),
				}),
			),
		}),
	),
});

export type Pyproject = typeof PyprojectSchema.Type;

export type UvPackage = typeof UvPackageSchema.Type;
export type UvLock = typeof UvLockSchema.Type;
export type PylockPackage = typeof PylockPackageSchema.Type;

export const decodeUvLock = Schema.decodeUnknownResult(UvLockSchema);
export const decodePylock = Schema.decodeUnknownResult(PylockSchema);
export const decodePyproject = Schema.decodeUnknownOption(PyprojectSchema);
