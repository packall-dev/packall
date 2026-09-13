import * as Schema from "effect/Schema";

import { OptionalFlagRecordSchema, StringRecordSchema, tolerant } from "./lenient.js";

/**
 * Every block is optional and a wrongly-typed one decodes as absent, so a
 * hand-edited manifest produces a shorter spec list rather than a failed read.
 */
export const PackageJsonSchema = Schema.Struct({
	dependencies: tolerant(StringRecordSchema),
	devDependencies: tolerant(StringRecordSchema),
	optionalDependencies: tolerant(StringRecordSchema),
	peerDependencies: tolerant(StringRecordSchema),
	peerDependenciesMeta: tolerant(OptionalFlagRecordSchema),
});

export type PackageJson = typeof PackageJsonSchema.Type;

export const decodePackageJson = Schema.decodeUnknownOption(PackageJsonSchema);
