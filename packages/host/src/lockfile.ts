import * as Schema from "effect/Schema";

import type { LockedTree } from "@packall/core";

const optionalText = Schema.optional(Schema.String);
const edge = {
	name: Schema.String,
	version: Schema.String,
	requirement: Schema.String,
	optional: Schema.Boolean,
	label: Schema.String,
	metadata: Schema.Unknown,
};
const lockedEdge = Schema.Struct(edge);
const lockedPackage = Schema.Struct({
	name: Schema.String,
	version: Schema.String,
	dependencies: Schema.Array(lockedEdge),
});

const tree: Schema.Schema<LockedTree> = Schema.Struct({
	format: Schema.String,
	lockfileVersion: Schema.String,
	path: Schema.String,
	importer: optionalText,
	packages: Schema.ReadonlyMap(Schema.String, lockedPackage),
	roots: Schema.Array(Schema.Struct({ ...edge, specifier: optionalText })),
	warnings: Schema.Array(Schema.String),
	incomplete: Schema.Array(Schema.String),
	refresh: optionalText,
	unbundled: Schema.optional(
		Schema.Array(Schema.Struct({ from: optionalText, edge: lockedEdge })),
	),
});
export const isLockedTree = Schema.is(tree);
