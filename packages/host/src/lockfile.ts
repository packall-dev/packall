import * as Schema from "effect/Schema";

import type { LockedTree } from "@packall/core";
import type { Plugin } from "@packall/plugin";

const optionalText = Schema.optional(Schema.String);
const edge = {
	name: Schema.String,
	version: Schema.String,
	snapshot: optionalText,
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

const treeSchema: Schema.Schema<LockedTree> = Schema.Struct({
	format: Schema.String,
	lockfileVersion: Schema.String,
	path: Schema.String,
	importer: optionalText,
	packages: Schema.ReadonlyMap(Schema.String, lockedPackage),
	snapshots: Schema.optional(Schema.ReadonlyMap(Schema.String, Schema.Array(lockedEdge))),
	roots: Schema.Array(Schema.Struct({ ...edge, specifier: optionalText })),
	warnings: Schema.Array(Schema.String),
	incomplete: Schema.Array(Schema.String),
	refresh: optionalText,
	unbundled: Schema.optional(
		Schema.Array(Schema.Struct({ from: optionalText, edge: lockedEdge })),
	),
});
export const isLockedTree = Schema.is(treeSchema);
const isLockSelection = Schema.is(
	Schema.Struct({ tree: treeSchema, warnings: Schema.optional(Schema.Array(Schema.String)) }),
);

// Capture getter-backed values once so the host plans the tree it validated.
export function checkedSelection({ tree, warnings }: Plugin.LockSelection): Plugin.LockSelection {
	const selection = { tree, warnings };
	if (!isLockSelection(selection)) throw new TypeError("Invalid lock selection");
	return selection;
}
