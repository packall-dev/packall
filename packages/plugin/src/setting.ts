import * as Effect from "effect/Effect";
import * as Pipeable from "effect/Pipeable";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { StandardSchemaV1 } from "effect/StandardSchema";

import type { ValueOf } from "@packall/core";

/** The serialized type of one value, as a command line, a form or a config file writes it. */
export type Scalar = { readonly type: "string" | "boolean" | "integer" };

/** What a setting's input is written as, known without running its validator. */
export type Hint = Scalar | { readonly type: "array"; readonly items: Scalar };

/**
 * The groups every host knows. A setting that names no group is listed under
 * `Other`, or under `Registry` when it is the plugin's registry setting.
 * @since next
 */
export const Group = {
	Input: "input",
	Output: "output",
	Selection: "selection",
	Registry: "registry",
	Other: "other",
} as const;

export type Group = ValueOf<typeof Group>;

/**
 * A {@link Group}, or a heading a plugin names for its own settings, which a
 * host shows under that name.
 * @since next
 */
export type GroupName = Group | (string & {});

/** @since next */
export const isGroup = Schema.is(Schema.Enum(Group));

const MAX_GROUP_LENGTH = 32;

function groupProblem(name: unknown): string | undefined {
	if (typeof name !== "string" || name === "" || name.trim() !== name)
		return "A setting group is a nonempty name with no space at either end";
	if (name.length > MAX_GROUP_LENGTH)
		return `Setting group "${name}" is longer than ${MAX_GROUP_LENGTH} characters`;
	const lower = name.toLowerCase();
	if (!isGroup(name) && isGroup(lower)) return `Write the "${name}" setting group as "${lower}"`;
	return undefined;
}

/**
 * Throws a `TypeError` unless `name` can head a group: a nonempty string of at
 * most 32 characters with no space at either end. A {@link Group} written in
 * another case, such as `"Selection"`, is refused, since it would show as a
 * second section beside that group.
 * @since next
 */
export function validateGroup(name: unknown): asserts name is GroupName {
	const problem = groupProblem(name);
	if (problem !== undefined) throw new TypeError(problem);
}

/**
 * One setting a plugin declares.
 *
 * `Input` is what a caller writes, and `Output` is what `schema` decodes it
 * to. A `Defaulted` setting has a `fallback`, so it is always present in
 * {@link Decoded}. `fallback` is typed by its serialized type alone: a
 * default kept through a later {@link withSchema} need not be one of the new
 * schema's choices, and decodes as an issue when it is not. A host never
 * shows a `Secret` setting's value: {@link describe} leaves out its default,
 * and an issue leaves out the validator's path and message.
 */
export type Field<
	Input = unknown,
	Output = unknown,
	Defaulted extends boolean = boolean,
	Secret extends boolean = boolean,
> = Pipeable.Pipeable & {
	readonly hint: Hint;
	readonly schema: StandardSchemaV1<Input, Output>;
	readonly description?: string | undefined;
	readonly path?: boolean | undefined;
	readonly group?: GroupName | undefined;
} & (Defaulted extends true
		? { readonly fallback: FallbackOf<Input> }
		: { readonly fallback?: undefined }) &
	(Secret extends true ? { readonly secret: true } : { readonly secret?: false | undefined });

/**
 * A plugin's settings, keyed by name. A preset is a `Fields` object that
 * another spreads into its own. Naming one of its keys again replaces that
 * setting.
 */
export type Fields = { readonly [name: string]: Field };

type Simplify<T> = { [K in keyof T]: T[K] } & {};
type InputOf<F extends Field> = StandardSchemaV1.InferInput<F["schema"]>;
type OutputOf<F extends Field> = StandardSchemaV1.InferOutput<F["schema"]>;
type DefaultedOf<F extends Field> = F extends { readonly fallback: unknown } ? true : false;
type SecretOf<F extends Field> = F extends { readonly secret: true } ? true : false;

/** The serialized type an input is one of: `"wheel"` is a string, `readonly [string]` a list of strings. */
type KindOf<I> = I extends string
	? string
	: I extends boolean
		? boolean
		: I extends number
			? number
			: I extends ReadonlyArray<infer Element>
				? ReadonlyArray<KindOf<Element>>
				: never;

/**
 * Whether a schema's input fits a setting of `Kind`: a narrower input of the
 * same kind, or a wider one. A list counts as narrower only when each element
 * fits once `any` is replaced, since `any` would let `[any, number]` pass as a
 * list of strings.
 */
type Fits<Kind, Input> = [Input] extends [never]
	? false
	: [Input] extends [Kind]
		? [Narrowed<Kind, Input>] extends [Kind]
			? true
			: false
		: [Kind] extends [Input]
			? true
			: false;

/** What a stored default may be for a setting whose caller writes `Input`. */
type FallbackOf<Input> = unknown extends Input ? unknown : KindOf<Input>;

type IsAny<T> = 0 extends 1 & T ? true : false;

/**
 * A list input read as `Readonly`, with each `any` element replaced by the
 * setting's `Element`. Maps one level, so it keeps a tuple's length and each
 * choice of a union.
 */
type ElementsOf<Element, Input> =
	Input extends ReadonlyArray<unknown>
		? { readonly [K in keyof Input]: IsAny<Input[K]> extends true ? Element : Input[K] }
		: Input;

/**
 * What a caller writes once a schema of `Input` validates a setting of
 * `Kind`. An `any` input is wider than the kind, an `any` element is the
 * kind's element, and an input that admits only an empty list keeps the
 * list's element kind.
 */
type Narrowed<Kind, Input> =
	IsAny<Input> extends true
		? Kind
		: [Input] extends [ReadonlyArray<never>]
			? Kind
			: [Input] extends [Kind]
				? ElementsOf<Kind extends ReadonlyArray<infer Element> ? Element : never, Input>
				: Kind;

/** What a caller writes for `S`. Every setting is optional, defaulted or not. */
export type Inputs<S extends Fields> = { readonly [K in keyof S]?: InputOf<S[K]> };

/** What a plugin receives for `S`. A setting with a default is always present. */
export type Decoded<S extends Fields> = Simplify<
	{
		readonly [K in keyof S as DefaultedOf<S[K]> extends true ? K : never]: OutputOf<S[K]>;
	} & {
		readonly [K in keyof S as DefaultedOf<S[K]> extends true ? never : K]?: OutputOf<S[K]>;
	}
>;

/** A setting as a host shows it, read without running a validator. */
export type Description = {
	/** The key in {@link Fields}. */
	readonly name: string;
	/** `name` in kebab-case, unique among the plugin's settings. */
	readonly option: string;
	readonly hint: Hint;
	readonly description?: string | undefined;
	readonly secret: boolean;
	/** Whether relative values resolve as filesystem paths. Present only when `true`. */
	readonly path?: true | undefined;
	/** Present only when the setting names one. */
	readonly group?: GroupName | undefined;
	/** The serialized default. Absent for a secret setting. */
	readonly default?: unknown;
};

/** One reason an input did not decode. `path` starts with the setting's name. */
export type Issue = {
	readonly path: ReadonlyArray<PropertyKey>;
	readonly message: string;
};

/** Settings no host can offer, such as two names that read as one option. */
export class SettingDefinitionError extends Error {
	readonly _tag = "SettingDefinitionError" as const;

	constructor(
		/** The settings at fault. */
		readonly names: ReadonlyArray<string>,
		message: string,
	) {
		super(message);
		this.name = "SettingDefinitionError";
	}
}

/** Input that a plugin's settings do not accept. */
export class SettingInputError extends Error {
	readonly _tag = "SettingInputError" as const;

	constructor(
		readonly issues: ReadonlyArray<Issue>,
		/** The registration whose settings these are, when a host decoded them. */
		readonly registration?: string | undefined,
	) {
		super(
			[
				registration === undefined
					? "Invalid settings"
					: `Invalid settings for ${registration}`,
				...issues.map((issue) => `  ${formatPath(issue.path)}: ${issue.message}`),
			].join("\n"),
		);
		this.name = "SettingInputError";
	}
}

function formatPath(path: ReadonlyArray<PropertyKey>): string {
	let text = "";
	for (const key of path) {
		if (typeof key === "number") text += `[${key}]`;
		else text += text === "" ? String(key) : `.${String(key)}`;
	}
	return text === "" ? "(settings)" : text;
}

type Result<Output> = StandardSchemaV1.Result<Output>;
type EffectInputSchema = Schema.ConstraintCodec<unknown, unknown, never, unknown>;

// Enumerable symbol so object spreads in modifiers and `Plugin.make` snapshots
// preserve the Effect schema while `JSON.stringify` and `Object.keys` ignore it.
const effectSchemaKey = Symbol.for("@packall/plugin/Setting/effectSchema");

const withEffectSchema = <T extends object>(
	target: T,
	effectSchema: EffectInputSchema | undefined,
): T => Object.freeze({ ...target, [effectSchemaKey]: effectSchema });

const isEffectInputSchema = (
	value: unknown,
): value is Schema.Codec<unknown, unknown, never, unknown> => Schema.isSchema(value);

const readEffectSchema = (field: Field) => {
	if (!Object.hasOwn(field, effectSchemaKey)) return undefined;
	const value: unknown = Reflect.get(field, effectSchemaKey);
	return isEffectInputSchema(value) ? value : undefined;
};

const scalarEffectSchema = (scalarHint: Scalar): EffectInputSchema => {
	switch (scalarHint.type) {
		case "string":
			return Schema.String;
		case "boolean":
			return Schema.Boolean;
		case "integer":
			return Schema.Int;
	}
};

const hintEffectSchema = (hint: Hint): EffectInputSchema =>
	hint.type === "array" ? Schema.Array(scalarEffectSchema(hint.items)) : scalarEffectSchema(hint);

/**
 * The Effect schema representing `field`'s serialized input.
 *
 * Preserves Effect schema constraints when the setting was built from or piped
 * through an Effect schema, and falls back to `field.hint` for opaque Standard
 * Schema validators. Paths are checked against their hint here because only
 * the host knows the directory to resolve them against before validation.
 * @since next
 */
export const inputSchema = (field: Field): EffectInputSchema => {
	const codec = readEffectSchema(field);
	const shape = hintEffectSchema(field.hint);
	if (
		field.path ||
		!codec ||
		codec.ast === Schema.Unknown.ast ||
		codec.ast === Schema.Any.ast ||
		(codec.ast === Schema.Number.ast && field.hint.type === "integer")
	)
		return shape;
	// Check the encoded side so a transformation can still return another kind.
	return Schema.flip(
		Schema.flip(codec).check(Schema.makeFilter((value) => matchesHint(value, field.hint))),
	);
};

const make = <Input, Output>(
	hint: Hint,
	schema: StandardSchemaV1<Input, Output>,
	effectSchema?: EffectInputSchema,
): Field<Input, Output, false, false> =>
	withEffectSchema({ ...Pipeable.Prototype, hint, schema }, effectSchema);

/**
 * A copy of `field` with `changes`, typed as `R`. Each caller's parameter
 * type has already checked that the changes give a setting of that type.
 */
const derive = <R>(
	field: Field,
	changes: Partial<Field> & { readonly [effectSchemaKey]?: EffectInputSchema | undefined },
): R =>
	// oxlint-disable-next-line typescript/consistent-type-assertions -- The modifiers compute the changed setting's type from the conditional types on their parameters, which TypeScript cannot relate to the spread.
	Object.freeze({ ...field, ...changes }) as R;

const scalar = <T>(type: Scalar["type"], schema: Schema.ConstraintCodec<T, T, never, unknown>) =>
	make({ type }, Schema.toStandardSchemaV1(schema), schema);

const text: Field<string, string, false, false> = scalar("string", Schema.String);
const boolean: Field<boolean, boolean, false, false> = scalar("boolean", Schema.Boolean);

/** An integer. `NaN` and the infinities do not decode. */
export const Int: Field<number, number, false, false> = scalar("integer", Schema.Int);

/** An integer of zero or more. */
export const NonNegativeInt: Field<number, number, false, false> = scalar(
	"integer",
	Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
);

const invalid: ReadonlyArray<StandardSchemaV1.Issue> = [{ message: "Invalid value" }];

// A failure may carry no issue, and still fails.
const issuesOf = <Output>(
	result: Result<Output>,
): ReadonlyArray<StandardSchemaV1.Issue> | undefined =>
	result.issues === undefined ? undefined : result.issues.length === 0 ? invalid : result.issues;

function combine<Output>(results: ReadonlyArray<Result<Output>>): Result<ReadonlyArray<Output>> {
	const issues = results.flatMap((result, index) =>
		(issuesOf(result) ?? []).map((issue) => ({
			message: issue.message,
			path: [index, ...(issue.path ?? [])],
		})),
	);
	if (issues.length > 0) return { issues };
	return {
		value: Object.freeze(
			results.flatMap((result) => (result.issues === undefined ? [result.value] : [])),
		),
	};
}

const hasItemModifier = (field: Field): boolean =>
	field.secret === true || field.fallback !== undefined || field.path === true;

/**
 * A list of `item`, which a caller writes as an array. Each element decodes
 * through `item`, and an issue's path starts with the element's index.
 */
function array<Input extends string | number | boolean, Output>(
	item: Field<Input, Output, false, false>,
): Field<ReadonlyArray<Input>, ReadonlyArray<Output>, false, false> {
	const items = item.hint;
	// The type refuses these, and this refuses them from a caller the type does not check.
	if (items.type === "array" || hasItemModifier(item)) {
		throw new TypeError(
			"Setting.Array takes a scalar setting with no default, secret or path modifier",
		);
	}
	const validate = (
		value: unknown,
	): Result<ReadonlyArray<Output>> | Promise<Result<ReadonlyArray<Output>>> => {
		if (!Array.isArray(value)) return { issues: [{ message: "Expected a list" }] };
		// `Array.from` visits a hole in a sparse array as `undefined`, so the element's schema reports it.
		const results = Array.from(value, (entry: unknown) => {
			try {
				return item.schema["~standard"].validate(entry);
			} catch {
				// Promise.all must still observe rejections from earlier items.
				return { issues: invalid };
			}
		});
		const settled = results.flatMap((result) =>
			Predicate.isPromiseLike(result) ? [] : [result],
		);
		return settled.length === results.length
			? combine(settled)
			: Promise.all(results).then(combine);
	};
	return make(
		{ type: "array", items },
		{ "~standard": { version: 1, vendor: item.schema["~standard"].vendor, validate } },
		Schema.Array(inputSchema(item)),
	);
}

export { array as Array, boolean as Boolean, text as String };

/**
 * Sets the group a host lists the setting under. Without one, a host picks a
 * {@link Group}. Throws as {@link validateGroup} does.
 * @since next
 */
export const withGroup = (group: GroupName) => {
	validateGroup(group);
	return <F extends Field>(field: F): F => derive<F>(field, { group });
};

/** Sets a setting's help text. */
export const withDescription =
	(description: string) =>
	<F extends Field>(field: F): F =>
		Object.freeze({ ...field, description });

/**
 * Sets the serialized default, replacing any earlier one. The default decodes
 * through the setting's schema, as a caller's input does. A list is copied,
 * so changing the array passed in changes no setting. `undefined` is not a
 * default: leave the default out instead.
 */
export const withDefault = <const Value>(fallback: Value) => {
	if (fallback === undefined) {
		throw new TypeError("Setting.withDefault takes a value; leave the default out for none");
	}
	const stored = Array.isArray(fallback) ? Object.freeze(Array.from(fallback)) : fallback;
	return <F extends Field>(
		field: F &
			([Value] extends [InputOf<F>] ? (undefined extends Value ? never : unknown) : never),
	): Field<InputOf<F>, OutputOf<F>, true, SecretOf<F>> =>
		derive<Field<InputOf<F>, OutputOf<F>, true, SecretOf<F>>>(field, { fallback: stored });
};

/**
 * Replaces a setting's validator.
 *
 * `schema` is a Standard Schema validator, or an Effect schema that needs no
 * services. Its input must be of the setting's serialized type: a string
 * setting takes a schema that decodes a string, such as
 * `Schema.NumberFromString` or `Schema.Literals(["wheel", "sdist"])`, and
 * not one that decodes a number. A narrower input, such as those literals,
 * narrows what a caller writes. A wider one, such as `unknown`, keeps the
 * serialized type.
 */
export const withSchema =
	<Input, Output>(
		schema:
			| StandardSchemaV1<Input, Output>
			| Schema.ConstraintCodec<Output, Input, never, unknown>,
	) =>
	<F extends Field>(
		field: F & (Fits<KindOf<InputOf<F>>, Input> extends true ? unknown : never),
	): Field<Narrowed<KindOf<InputOf<F>>, Input>, Output, DefaultedOf<F>, SecretOf<F>> =>
		derive<Field<Narrowed<KindOf<InputOf<F>>, Input>, Output, DefaultedOf<F>, SecretOf<F>>>(
			field,
			{
				schema: "~standard" in schema ? schema : Schema.toStandardSchemaV1(schema),
				[effectSchemaKey]: isEffectInputSchema(schema) ? schema : undefined,
			},
		);

/** Marks a setting's value as one a host never shows. */
export const secret = <F extends Field>(
	field: F,
): Field<InputOf<F>, OutputOf<F>, DefaultedOf<F>, true> =>
	derive<Field<InputOf<F>, OutputOf<F>, DefaultedOf<F>, true>>(field, { secret: true });

const isStringHint = (hint: Hint): boolean =>
	hint.type === "string" || (hint.type === "array" && hint.items.type === "string");

/**
 * Marks a string or string-list setting as filesystem path input.
 *
 * A host resolves relative paths from the declaring config file, or from `cwd`
 * when supplied on the command line or through a default. Empty and whitespace-only
 * strings reach the field validator unchanged, including in lists. A secret path
 * must be supplied explicitly and cannot have a default.
 * @since next
 */
export const path = <F extends Field>(
	field: F & (KindOf<InputOf<F>> extends string | ReadonlyArray<string> ? unknown : never),
): F => {
	if (!isStringHint(field.hint)) {
		throw new TypeError("Setting.path applies only to string or string-list settings");
	}
	return derive<F>(field, { path: true });
};

const camelCase = /^[a-z][a-zA-Z0-9]*$/;
const kebabCase = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/;

function optionFor(name: string): string | undefined {
	if (kebabCase.test(name)) return name;
	// Two capitals in a row have no single kebab-case spelling: `retryURL`.
	if (!camelCase.test(name) || /[A-Z]{2}/.test(name)) return undefined;
	return name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

function matchesScalar(value: unknown, hint: Scalar): boolean {
	switch (hint.type) {
		case "string":
			return typeof value === "string";
		case "boolean":
			return typeof value === "boolean";
		case "integer":
			return Number.isSafeInteger(value);
	}
}

function matchesHint(value: unknown, hint: Hint): boolean {
	if (hint.type !== "array") return matchesScalar(value, hint);
	// `Array.from` visits a hole in a sparse array as `undefined`, which matches no scalar.
	return (
		Array.isArray(value) && Array.from(value).every((entry) => matchesScalar(entry, hint.items))
	);
}

function groupError(name: string, group: Field["group"]): string | undefined {
	if (group === undefined) return undefined;
	const problem = groupProblem(group);
	return problem && `${problem}, in setting ${JSON.stringify(name)}`;
}

function fieldError(name: string, field: Field): string | undefined {
	if (field.path && field.secret && field.fallback !== undefined) {
		return `Secret path setting "${name}" cannot have a default`;
	}
	if (field.path === true && !isStringHint(field.hint)) {
		return `Setting ${JSON.stringify(name)} cannot be a path: its serialized type is ${field.hint.type}`;
	}
	if (field.fallback !== undefined && !matchesHint(field.fallback, field.hint)) {
		return `The default of ${JSON.stringify(name)} is not a serialized ${field.hint.type}`;
	}
	return groupError(name, field.group);
}

function definitionError(fields: Fields): SettingDefinitionError | undefined {
	const byOption = new Map<string, string>();
	for (const [name, field] of Object.entries(fields)) {
		const option = optionFor(name);
		if (option === undefined) {
			return new SettingDefinitionError(
				[name],
				`Setting ${JSON.stringify(name)} is neither camelCase nor kebab-case`,
			);
		}
		const other = byOption.get(option);
		if (other !== undefined) {
			return new SettingDefinitionError(
				[other, name],
				`Settings ${JSON.stringify(other)} and ${JSON.stringify(name)} both read as ${option}`,
			);
		}
		byOption.set(option, name);
		const message = fieldError(name, field);
		if (message !== undefined) return new SettingDefinitionError([name], message);
	}
	return undefined;
}

const describeField = ([name, field]: [string, Field]): Description => {
	const hidden = field.secret === true;
	return {
		name,
		option: optionFor(name) ?? name,
		hint: field.hint,
		...(field.description === undefined ? {} : { description: field.description }),
		secret: hidden,
		...(field.path === true ? { path: true } : {}),
		...(field.group === undefined ? {} : { group: field.group }),
		...(hidden || field.fallback === undefined ? {} : { default: field.fallback }),
	};
};

/**
 * The settings as a host shows them, in declaration order.
 *
 * Runs no validator. Fails when a name is neither camelCase nor kebab-case,
 * when two names read as one option, such as `retryCount` and `retry-count`,
 * when a default does not match its hint, or when {@link validateGroup}
 * refuses a group. A path must be a string or string list and cannot have a
 * default if it is secret.
 */
export const describe = (
	fields: Fields,
): Effect.Effect<ReadonlyArray<Description>, SettingDefinitionError> => {
	const error = definitionError(fields);
	return error === undefined
		? Effect.succeed(Object.entries(fields).map(describeField))
		: Effect.fail(error);
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const segmentKey = (segment: PropertyKey | StandardSchemaV1.PathSegment): PropertyKey =>
	typeof segment === "object" ? segment.key : segment;

// A validator from another realm, or one that returns a thenable, fails `instanceof Promise`.
const settle = <Output>(
	pending: Result<Output> | PromiseLike<Result<Output>>,
): Effect.Effect<Result<Output>> =>
	Predicate.isPromiseLike(pending)
		? Effect.promise(() => Promise.resolve(pending))
		: Effect.succeed(pending);

const decodeValue = (
	field: Field,
	source: unknown,
	basePath: ReadonlyArray<PropertyKey>,
	prefix: string,
): Effect.Effect<
	| { readonly value: unknown; readonly issues?: undefined }
	| { readonly issues: ReadonlyArray<Issue> }
> => {
	// A validator may hand back the list it is given, and the plugin may then change it, so it gets
	// its own copy. `slice` keeps a hole in a sparse list for `Setting.Array` to report.
	const value = Array.isArray(source) ? source.slice() : source;
	// A validator may build a path or a message from the value, so a secret's one issue names only
	// the setting.
	const concealed = [{ path: basePath, message: `${prefix}Invalid value` }];
	return Effect.suspend(() => settle(field.schema["~standard"].validate(value))).pipe(
		Effect.map((result) =>
			result.issues === undefined
				? result
				: {
						issues:
							field.secret === true
								? concealed
								: (issuesOf(result) ?? invalid).map((issue) => ({
										path: [...basePath, ...(issue.path ?? []).map(segmentKey)],
										message: prefix + issue.message,
									})),
					},
		),
		Effect.catchDefect(() => Effect.succeed({ issues: concealed })),
	);
};

function expectedScalarMessage(hint: Scalar): string {
	switch (hint.type) {
		case "string":
			return "Expected a string";
		case "boolean":
			return "Expected a boolean";
		case "integer":
			return "Expected an integer";
	}
}

function expectedHintMessage(hint: Hint): string {
	return hint.type === "array"
		? `Expected a list of ${hint.items.type}s`
		: expectedScalarMessage(hint);
}

function shapeIssues(field: Field, value: unknown): ReadonlyArray<Issue> {
	const { hint } = field;
	if (matchesHint(value, hint)) return [];
	if (field.secret) return [{ path: [], message: "Invalid value" }];
	if (hint.type === "array" && Array.isArray(value)) {
		return Array.from(value).flatMap((entry, index) =>
			matchesScalar(entry, hint.items)
				? []
				: [{ path: [index], message: expectedScalarMessage(hint.items) }],
		);
	}
	return [{ path: [], message: expectedHintMessage(hint) }];
}

/**
 * Checks a supplied serialized value without applying a default or replacing
 * the input with a validator's decoded output. Issue paths are relative to
 * the field. A secret reports only that its value is invalid.
 * @since next
 */
export const validateInput = (
	field: Field,
	value: unknown,
): Effect.Effect<ReadonlyArray<Issue>> => {
	const issues = shapeIssues(field, value);
	if (issues.length) return Effect.succeed(issues);
	return Effect.map(decodeValue(field, value, [], ""), (result) => result.issues ?? []);
};

/** What a caller wrote, as an object of settings. Nothing written reads as no settings. */
const settingsOf = (
	input: unknown,
): Effect.Effect<Readonly<Record<string, unknown>>, SettingInputError> => {
	const given = input === undefined ? {} : input;
	return isRecord(given)
		? Effect.succeed(given)
		: Effect.fail(
				new SettingInputError([{ path: [], message: "Expected an object of settings" }]),
			);
};

const unknownSettings = (fields: Fields, given: Readonly<Record<string, unknown>>): Array<Issue> =>
	Object.keys(given).flatMap((key) =>
		Object.hasOwn(fields, key) ? [] : [{ path: [key], message: "Unknown setting" }],
	);

/**
 * Decodes what a caller wrote for `fields`.
 *
 * A setting that is absent or `undefined` takes its default, and one without
 * a default is absent from the result, which has no prototype. Every other
 * value decodes, `false`, `0` and `[]` included. A schema receives its own
 * copy of a list. Fails with every issue at once, including one for each key
 * `fields` does not declare. A secret setting has one issue, which names only
 * the setting and says only that its value is invalid.
 */
export const decode = <S extends Fields>(
	fields: S,
	input: unknown,
): Effect.Effect<Decoded<S>, SettingDefinitionError | SettingInputError> =>
	Effect.gen(function* () {
		const definition = definitionError(fields);
		if (definition !== undefined) return yield* Effect.fail(definition);
		const given = yield* settingsOf(input);
		const issues = unknownSettings(fields, given);
		// Without a prototype, an omitted setting named `toString` reads as absent.
		const decoded: Record<string, unknown> = Object.create(null);
		for (const [name, field] of Object.entries(fields)) {
			const explicit = Object.hasOwn(given, name) ? given[name] : undefined;
			const value = explicit === undefined ? field.fallback : explicit;
			if (value === undefined) continue;
			const result = yield* decodeValue(
				field,
				value,
				[name],
				explicit === undefined ? "Invalid default: " : "",
			);
			if (result.issues !== undefined) issues.push(...result.issues);
			else decoded[name] = result.value;
		}
		if (issues.length > 0) return yield* Effect.fail(new SettingInputError(issues));
		// oxlint-disable-next-line typescript/consistent-type-assertions -- Each key of `fields` decoded through its own schema above, which TypeScript cannot follow through a loop over `Object.entries`.
		return Object.freeze(decoded) as Decoded<S>;
	});
