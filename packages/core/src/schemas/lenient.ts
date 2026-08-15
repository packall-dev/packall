/**
 * Schemas for JSON nobody controls.
 *
 * Registry responses, lockfiles and hand-edited package.json files all arrive
 * as untyped JSON, and the rule at every one of those boundaries is the same:
 * drop what cannot be understood, keep the rest. A bundler that rejects a
 * packument because one published version carries a field it has never seen is
 * useless against exactly the private registries it exists to serve.
 *
 * Effect Schema does the narrowing, which is what keeps those boundaries free
 * of casts and hand-rolled `typeof` ladders. What this module adds on top of
 * the stock combinators is that tolerance: `Schema.Record(String, String)`
 * fails the whole record over one numeric value, where the wire format wants
 * that entry skipped and its neighbours kept.
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Getter from "effect/SchemaGetter";

import { isRecord } from "../utils/is-record.js";

/**
 * An optional field that goes *absent* rather than failing when it is
 * malformed.
 *
 * This is the difference between "we do not understand this field" and "we do
 * not understand this document". An `os: "linux"` where an array was expected
 * costs the platform filter one signal; it should not cost the run the package.
 */
export const tolerant = <S extends Schema.Top>(schema: S) =>
	Schema.optional(
		Schema.UndefinedOr(schema).pipe(
			Schema.catchDecoding(() => Effect.succeed(Option.some(undefined))),
		),
	);

/**
 * Keeps only the string-valued members of an untyped object.
 *
 * `{ "lodash": "^4.0.0", "broken": 3 }` decodes to `{ "lodash": "^4.0.0" }`.
 * Per-entry rather than whole-record tolerance, because one unreadable edge in
 * a dependency block is no reason to forget the others.
 */
export const StringRecordSchema = Schema.Record(Schema.String, Schema.Unknown).pipe(
	Schema.decodeTo(Schema.Record(Schema.String, Schema.String), {
		decode: Getter.transform((raw: Record<string, unknown>) => {
			const out: Record<string, string> = {};
			for (const [key, value] of Object.entries(raw)) {
				if (typeof value === "string") out[key] = value;
			}
			return out;
		}),
		encode: Getter.passthroughSubtype(),
	}),
);

/** The same per-entry tolerance for a list: `["linux", 7]` decodes to `["linux"]`. */
export const StringArraySchema = Schema.Array(Schema.Unknown).pipe(
	Schema.decodeTo(Schema.Array(Schema.String), {
		decode: Getter.transform((raw: ReadonlyArray<unknown>) =>
			raw.flatMap((entry) => (typeof entry === "string" ? entry : [])),
		),
		encode: Getter.passthroughSubtype(),
	}),
);

/**
 * `peerDependenciesMeta`, normalised.
 *
 * Only `optional` is read, and only its `true` is meaningful — npm writes the
 * flag as a boolean, a hand-edited file may carry anything, and every other
 * value means "not optional".
 */
export const OptionalFlagRecordSchema = Schema.Record(Schema.String, Schema.Unknown).pipe(
	Schema.decodeTo(Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean })), {
		decode: Getter.transform((raw: Record<string, unknown>) => {
			const out: Record<string, { optional: boolean }> = {};
			for (const [key, value] of Object.entries(raw)) {
				if (isRecord(value)) out[key] = { optional: value["optional"] === true };
			}
			return out;
		}),
		encode: Getter.passthroughSubtype(),
	}),
);

/*
 * The `Optional…` variants below decode an empty result to `undefined`.
 *
 * Absent has to stay absent. `dependencies: {}` and no `dependencies` at all
 * read the same to the resolver, but the first one travels into a bundle
 * manifest claiming the registry published an empty block — a difference
 * somebody diffing two manifests has to explain.
 */

const absentWhenEmpty = <T extends Record<string, unknown>>(value: T): T | undefined =>
	Object.keys(value).length > 0 ? value : undefined;

export const OptionalStringRecordSchema = StringRecordSchema.pipe(
	Schema.decodeTo(Schema.UndefinedOr(Schema.Record(Schema.String, Schema.String)), {
		decode: Getter.transform(absentWhenEmpty<Record<string, string>>),
		encode: Getter.transform((value: Record<string, string> | undefined) => value ?? {}),
	}),
);

export const OptionalStringArraySchema = StringArraySchema.pipe(
	Schema.decodeTo(Schema.UndefinedOr(Schema.Array(Schema.String)), {
		decode: Getter.transform((value: ReadonlyArray<string>) =>
			value.length > 0 ? value : undefined,
		),
		encode: Getter.transform((value: ReadonlyArray<string> | undefined) => value ?? []),
	}),
);

export const OptionalFlagRecordOrAbsentSchema = OptionalFlagRecordSchema.pipe(
	Schema.decodeTo(
		Schema.UndefinedOr(
			Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean })),
		),
		{
			decode: Getter.transform(
				absentWhenEmpty<Record<string, { readonly optional: boolean }>>,
			),
			encode: Getter.transform(
				(value: Record<string, { readonly optional: boolean }> | undefined) => value ?? {},
			),
		},
	),
);
