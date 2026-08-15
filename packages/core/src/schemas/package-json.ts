/**
 * The package.json blocks `--file` reads, and what counts as readable.
 *
 * A narrow view on purpose: the only thing this tool wants from a package.json
 * is which packages it declares. Everything else — `scripts`, `exports`, the
 * half of the file that belongs to a bundler — is none of its business, and a
 * schema that insisted on understanding it would reject files that are fine.
 *
 * Every block is optional and every wrongly-typed one is simply absent, so a
 * hand-edited manifest produces a smaller spec list rather than a crash. That
 * is what `tolerant` buys: a `dependencies: "all of them"` loses one block, not
 * the file.
 */
import * as Schema from "effect/Schema";

import { OptionalFlagRecordSchema, StringRecordSchema, tolerant } from "./lenient.js";

export const PackageJsonSchema = Schema.Struct({
	dependencies: tolerant(StringRecordSchema),
	devDependencies: tolerant(StringRecordSchema),
	optionalDependencies: tolerant(StringRecordSchema),
	peerDependencies: tolerant(StringRecordSchema),
	peerDependenciesMeta: tolerant(OptionalFlagRecordSchema),
});

export type PackageJson = typeof PackageJsonSchema.Type;

export const decodePackageJson = Schema.decodeUnknownOption(PackageJsonSchema);
