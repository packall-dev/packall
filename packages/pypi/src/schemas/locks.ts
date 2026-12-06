import * as Schema from "effect/Schema";

import { StringArraySchema, tolerant } from "@packall/core";

/**
 * One entry of a `uv.lock` dependency list. `version` is written only where
 * the lock holds several versions of the project, and `extra` names the
 * extras the dependency is asked for with.
 */
const UvDependencySchema = Schema.Struct({
	name: Schema.NonEmptyString,
	version: Schema.optional(Schema.String),
	marker: Schema.optional(Schema.String),
	extra: Schema.optional(Schema.Array(Schema.String)),
});

const UvDependencyGroupsSchema = Schema.Record(Schema.String, Schema.Array(UvDependencySchema));

/**
 * One `[[package]]` of a `uv.lock`. `source` has one key, which says where the
 * project comes from: `registry`, `editable`, `virtual`, `directory`, `path`,
 * `git` or `url`. A project on disk may have no `version`.
 */
const UvPackageSchema = Schema.Struct({
	name: Schema.NonEmptyString,
	version: Schema.optional(Schema.String),
	source: Schema.Record(Schema.String, Schema.Unknown),
	dependencies: Schema.optional(Schema.Array(UvDependencySchema)),
	"optional-dependencies": Schema.optional(UvDependencyGroupsSchema),
	"dev-dependencies": Schema.optional(UvDependencyGroupsSchema),
});

const UvLockSchema = Schema.Struct({
	version: Schema.Number,
	package: Schema.optional(Schema.Array(UvPackageSchema)),
});

/** A PEP 751 package's dependency, which names the package it is by any of its keys. */
const PylockDependencySchema = Schema.Struct({
	name: Schema.optional(Schema.String),
	version: Schema.optional(Schema.String),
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
 * The part of a `pyproject.toml` a lock is checked against: its dependencies,
 * and the projects uv takes from somewhere other than an index.
 */
const PyprojectSchema = Schema.Struct({
	project: tolerant(Schema.Struct({ dependencies: tolerant(StringArraySchema) })),
	tool: tolerant(
		Schema.Struct({
			uv: tolerant(
				Schema.Struct({ sources: tolerant(Schema.Record(Schema.String, Schema.Unknown)) }),
			),
		}),
	),
});

export type UvDependency = typeof UvDependencySchema.Type;
export type UvPackage = typeof UvPackageSchema.Type;
export type PylockPackage = typeof PylockPackageSchema.Type;

export const decodeUvLock = Schema.decodeUnknownResult(UvLockSchema);
export const decodePylock = Schema.decodeUnknownResult(PylockSchema);
export const decodePyproject = Schema.decodeUnknownOption(PyprojectSchema);
