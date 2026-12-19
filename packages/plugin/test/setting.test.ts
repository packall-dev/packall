import * as vm from "node:vm";

import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { StandardSchemaV1 } from "effect/StandardSchema";

import { Setting } from "../src/index.js";

// Validates asynchronously and exposes nothing a host could inspect.
const pythonVersion: StandardSchemaV1<string, string> = {
	"~standard": {
		version: 1,
		vendor: "example",
		validate: async (value) =>
			typeof value === "string" && /^3\.\d+$/.test(value)
				? { value }
				: { issues: [{ message: "Use a Python version such as 3.12" }] },
	},
};

// A Standard Schema validator whose input is a mutable array, as some libraries declare it.
const mutableList: StandardSchemaV1<Array<string>, Array<string>> = {
	"~standard": {
		version: 1,
		vendor: "example",
		validate: (value) =>
			Array.isArray(value) && value.every((entry) => typeof entry === "string")
				? { value: value.map(String) }
				: { issues: [{ message: "Expected a list of strings" }] },
	},
};

// A validator that accepts any input and declares no narrower one.
const anyString: StandardSchemaV1<unknown, string> = {
	"~standard": {
		version: 1,
		vendor: "example",
		validate: (value) =>
			typeof value === "string" ? { value } : { issues: [{ message: "Expected a string" }] },
	},
};

// A validator whose `validate` reads its own object, as a class instance's method does.
class Prefixed {
	readonly version = 1;
	readonly vendor = "example";
	readonly prefix = "v";
	validate(value: unknown): StandardSchemaV1.Result<string> {
		return typeof value === "string" && value.startsWith(this.prefix)
			? { value }
			: { issues: [{ message: `Expected ${this.prefix}…` }] };
	}
}
const prefixed: StandardSchemaV1<string, string> = { "~standard": new Prefixed() };

// A promise made in another realm is not an `instanceof` this realm's `Promise`.
const otherRealm: StandardSchemaV1<string, string> = {
	"~standard": {
		version: 1,
		vendor: "example",
		validate: () =>
			vm.runInNewContext(
				"Promise.resolve({ issues: [{ message: 'Refused in another realm' }] })",
			),
	},
};

// Declares its input as `any`, as a validator written without types does.
// oxlint-disable-next-line typescript/no-explicit-any -- The case under test is a validator typed with `any`.
const anyInput: StandardSchemaV1<any, string> = {
	"~standard": {
		version: 1,
		vendor: "example",
		validate: (value) =>
			typeof value === "string" ? { value } : { issues: [{ message: "Expected a string" }] },
	},
};

// Accepts only an empty list.
const emptyOnly: StandardSchemaV1<readonly [], readonly []> = {
	"~standard": {
		version: 1,
		vendor: "example",
		validate: (value) =>
			Array.isArray(value) && value.length === 0
				? { value: [] }
				: { issues: [{ message: "Expected an empty list" }] },
	},
};

// Fails without saying why, which the Standard Schema result type allows.
const silentFailure: StandardSchemaV1<string, string> = {
	"~standard": { version: 1, vendor: "example", validate: () => ({ issues: [] }) },
};

// Returns the array it was given, typed as mutable.
const sameList: StandardSchemaV1<Array<string>, Array<string>> = {
	"~standard": {
		version: 1,
		vendor: "example",
		validate: (value) =>
			Array.isArray(value) && value.every((entry) => typeof entry === "string")
				? { value }
				: { issues: [{ message: "Expected a list of strings" }] },
	},
};

// Refuses every value, naming the value in its issue's path.
const echoesPath: StandardSchemaV1<string, string> = {
	"~standard": {
		version: 1,
		vendor: "example",
		validate: (value) => ({ issues: [{ message: "Refused", path: [String(value)] }] }),
	},
};

// Resolves through a plain thenable rather than a `Promise`.
const thenable: StandardSchemaV1<string, string> = {
	"~standard": {
		version: 1,
		vendor: "example",
		validate: (value) =>
			vm.runInNewContext("({ then: (resolve) => resolve({ value: value + '!' }) })", {
				value,
			}),
	},
};

// Answers "b" asynchronously and every other element at once.
const asyncForB: StandardSchemaV1<string, string> = {
	"~standard": {
		version: 1,
		vendor: "example",
		validate: (value) =>
			typeof value !== "string"
				? { issues: [{ message: "Expected a string" }] }
				: value === "b"
					? Promise.resolve({ value })
					: { value },
	},
};

const network = {
	retryCount: Setting.NonNegativeInt.pipe(
		Setting.withDefault(2),
		Setting.withDescription("Retries after a failed request"),
	),
	verifyTls: Setting.Boolean.pipe(
		Setting.withDefault(true),
		Setting.withDescription("Verify the server certificate"),
	),
} satisfies Setting.Fields;

const settings = {
	...network,
	retryCount: network.retryCount.pipe(Setting.withDefault(3)),
	python: Setting.String.pipe(
		Setting.withSchema(pythonVersion),
		Setting.withDescription("Target Python version"),
	),
	platform: Setting.Array(Setting.String).pipe(Setting.withDescription("Target platforms")),
	sizeLimit: Setting.String.pipe(
		Setting.withSchema(Schema.NumberFromString.check(Schema.isFinite())),
		Setting.withDescription("Size limit in MB, entered as text"),
	),
	token: Setting.String.pipe(
		Setting.secret,
		Setting.withDescription("Credential supplied separately"),
	),
} satisfies Setting.Fields;

describe("types", () => {
	it("separates what a caller writes from what a plugin receives", () => {
		expectTypeOf<Setting.Inputs<typeof settings>>().toEqualTypeOf<{
			readonly retryCount?: number;
			readonly verifyTls?: boolean;
			readonly python?: string;
			readonly platform?: ReadonlyArray<string>;
			readonly sizeLimit?: string;
			readonly token?: string;
		}>();
		expectTypeOf<Setting.Decoded<typeof settings>>().toEqualTypeOf<{
			readonly retryCount: number;
			readonly verifyTls: boolean;
			readonly python?: string;
			readonly platform?: ReadonlyArray<string>;
			readonly sizeLimit?: number;
			readonly token?: string;
		}>();
	});

	it("keeps a default across a later schema and a schema across a later default", () => {
		const fields = {
			schemaLast: Setting.String.pipe(
				Setting.withDefault("1"),
				Setting.withSchema(Schema.NumberFromString),
			),
			defaultLast: Setting.String.pipe(
				Setting.withSchema(Schema.NumberFromString),
				Setting.withDefault("1"),
			),
		} satisfies Setting.Fields;
		expectTypeOf<Setting.Decoded<typeof fields>>().toEqualTypeOf<{
			readonly schemaLast: number;
			readonly defaultLast: number;
		}>();
	});

	it("refuses a default or a schema the serialized type does not allow", () => {
		// @ts-expect-error A count is written as a number.
		expectTypeOf(Setting.Int.pipe(Setting.withDefault("3"))).not.toBeNever();
		// @ts-expect-error `NumberFromString` decodes a string, and a count is written as a number.
		expectTypeOf(Setting.Int.pipe(Setting.withSchema(Schema.NumberFromString))).not.toBeNever();
	});

	it("refuses an element that is a list, has a default or is secret", () => {
		expect
			.soft(() =>
				// @ts-expect-error An array holds scalars.
				Setting.Array(Setting.Array(Setting.String)),
			)
			.toThrow(TypeError);
		expect
			.soft(() =>
				// @ts-expect-error An element has no default of its own.
				Setting.Array(Setting.String.pipe(Setting.withDefault("x"))),
			)
			.toThrow(TypeError);
		expect
			.soft(() =>
				// @ts-expect-error A secret is the whole list, not one element.
				Setting.Array(Setting.String.pipe(Setting.secret)),
			)
			.toThrow(TypeError);
	});

	it("keeps a setting secret through the modifiers after it", () => {
		const token = Setting.String.pipe(
			Setting.secret,
			Setting.withSchema(Schema.NonEmptyString),
			Setting.withDescription("Credential"),
		);
		expectTypeOf(token).toExtend<{ readonly secret: true }>();
		expectTypeOf(token.pipe(Setting.withDefault("x"))).toExtend<{ readonly secret: true }>();
		// @ts-expect-error A secret is the whole list, not one element.
		expect(() => Setting.Array(token)).toThrow(TypeError);
	});

	it("narrows what a caller writes to a schema's narrower input of the same kind", () => {
		const fields = {
			format: Setting.String.pipe(Setting.withSchema(Schema.Literals(["wheel", "sdist"]))),
			platforms: Setting.Array(Setting.String).pipe(
				Setting.withSchema(Schema.NonEmptyArray(Schema.String)),
			),
			tags: Setting.Array(Setting.String).pipe(Setting.withSchema(mutableList)),
			opaque: Setting.String.pipe(Setting.withSchema(anyString)),
		} satisfies Setting.Fields;
		expectTypeOf<Setting.Inputs<typeof fields>>().toEqualTypeOf<{
			readonly format?: "wheel" | "sdist";
			readonly platforms?: readonly [string, ...Array<string>];
			readonly tags?: ReadonlyArray<string>;
			readonly opaque?: string;
		}>();
		expectTypeOf<Setting.Decoded<typeof fields>>().toEqualTypeOf<{
			readonly format?: "wheel" | "sdist";
			readonly platforms?: readonly [string, ...Array<string>];
			readonly tags?: Array<string>;
			readonly opaque?: string;
		}>();
	});

	it("lets an override replace a preset's choices with others of the same kind", () => {
		const preset = {
			format: Setting.String.pipe(
				Setting.withSchema(Schema.Literals(["wheel", "sdist"])),
				Setting.withDefault("wheel"),
			),
		} satisfies Setting.Fields;
		const fields = {
			...preset,
			format: preset.format.pipe(Setting.withSchema(Schema.Literals(["wheel", "egg"]))),
		} satisfies Setting.Fields;
		expectTypeOf<Setting.Inputs<typeof fields>>().toEqualTypeOf<{
			readonly format?: "wheel" | "egg";
		}>();
		expectTypeOf<Setting.Decoded<typeof fields>>().toEqualTypeOf<{
			readonly format: "wheel" | "egg";
		}>();
	});

	it("refuses a schema whose input is of another kind", () => {
		// @ts-expect-error A string setting takes a schema that decodes a string.
		expectTypeOf(Setting.String.pipe(Setting.withSchema(Schema.Number))).not.toBeNever();
		const yes = Schema.Literals(["yes"]);
		// @ts-expect-error A flag is written as a boolean.
		expectTypeOf(Setting.Boolean.pipe(Setting.withSchema(yes))).not.toBeNever();
		const list = Setting.Array(Setting.String);
		// @ts-expect-error A list setting takes a schema that decodes a list.
		expectTypeOf(list.pipe(Setting.withSchema(Schema.String))).not.toBeNever();
		const format = Setting.String.pipe(Setting.withSchema(Schema.Literals(["wheel", "sdist"])));
		// @ts-expect-error The default is one of the choices.
		expectTypeOf(format.pipe(Setting.withDefault("egg"))).not.toBeNever();
	});
});

describe("presets", () => {
	it.effect("leaves a preset as it was when a spread overrides one of its settings", () =>
		Effect.gen(function* () {
			expect.soft(network.retryCount.fallback).toBe(2);
			expect.soft(settings.retryCount.fallback).toBe(3);
			expect.soft(settings.retryCount.description).toBe("Retries after a failed request");
			expect
				.soft(yield* Setting.decode(network, {}))
				.toEqual({ retryCount: 2, verifyTls: true });
		}),
	);

	it.effect("decodes an overriding setting through the setting it replaced", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(Setting.decode(settings, { retryCount: -1 }));
			expect(error).toBeInstanceOf(Setting.SettingInputError);
		}),
	);
});

describe("decode", () => {
	it.effect("leaves out a setting that is omitted and has no default", () =>
		Effect.gen(function* () {
			const decoded = yield* Setting.decode(settings, {});
			expect.soft(decoded).toEqual({ retryCount: 3, verifyTls: true });
			expect.soft(Object.keys(decoded)).toEqual(["retryCount", "verifyTls"]);
		}),
	);

	it.effect("treats `undefined` as omitted", () =>
		Effect.gen(function* () {
			expect(
				yield* Setting.decode(settings, { retryCount: undefined, python: undefined }),
			).toEqual({
				retryCount: 3,
				verifyTls: true,
			});
		}),
	);

	it.effect("keeps false, zero and an empty list", () =>
		Effect.gen(function* () {
			expect(
				yield* Setting.decode(settings, { retryCount: 0, verifyTls: false, platform: [] }),
			).toEqual({ retryCount: 0, verifyTls: false, platform: [] });
		}),
	);

	it.effect("decodes through a transformation and keeps a string a string", () =>
		Effect.gen(function* () {
			const decoded = yield* Setting.decode(settings, { sizeLimit: "025", python: "3.10" });
			expect.soft(decoded.sizeLimit).toBe(25);
			expect.soft(decoded.python).toBe("3.10");
		}),
	);

	it.effect("keeps the order of a list and transforms each element", () =>
		Effect.gen(function* () {
			const sizes = {
				size: Setting.Array(
					Setting.String.pipe(Setting.withSchema(Schema.NumberFromString)),
				),
			};
			const decoded = yield* Setting.decode(sizes, { size: ["2", "1"] });
			expect.soft(decoded.size).toEqual([2, 1]);
			expect.soft(Object.isFrozen(decoded.size)).toBe(true);
		}),
	);

	it.effect("reports every issue at once, with the path to each", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				Setting.decode(settings, {
					retryCount: -1,
					platform: ["linux", 3],
					python: "latest",
					platforms: ["linux"],
				}),
			);
			expect(error).toBeInstanceOf(Setting.SettingInputError);
			if (!(error instanceof Setting.SettingInputError)) return;
			expect(error.issues.map((issue) => issue.path)).toEqual([
				["platforms"],
				["retryCount"],
				["python"],
				["platform", 1],
			]);
			expect.soft(error.issues[0]?.message).toBe("Unknown setting");
			expect.soft(error.issues[2]?.message).toBe("Use a Python version such as 3.12");
			expect.soft(error.message).toContain("platform[1]: ");
		}),
	);

	it.effect("says only that a secret is invalid", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(Setting.decode(settings, { token: 12_345 }));
			expect(error).toBeInstanceOf(Setting.SettingInputError);
			if (!(error instanceof Setting.SettingInputError)) return;
			expect.soft(error.issues).toEqual([{ path: ["token"], message: "Invalid value" }]);
			expect.soft(error.message).not.toContain("12345");
		}),
	);

	it.effect("leaves the validator's path out of a secret's issue", () =>
		Effect.gen(function* () {
			const fields = {
				token: Setting.String.pipe(Setting.withSchema(echoesPath), Setting.secret),
			};
			const error = yield* Effect.flip(Setting.decode(fields, { token: "hunter2" }));
			expect(error).toBeInstanceOf(Setting.SettingInputError);
			if (!(error instanceof Setting.SettingInputError)) return;
			expect.soft(error.issues).toEqual([{ path: ["token"], message: "Invalid value" }]);
			expect.soft(error.message).not.toContain("hunter2");
		}),
	);

	it.effect("leaves out an omitted setting named like an `Object` property", () =>
		Effect.gen(function* () {
			const fields = { constructor: Setting.String, toString: Setting.String };
			const decoded = yield* Setting.decode(fields, {});
			expect.soft(decoded.constructor).toBeUndefined();
			expect.soft(decoded.toString).toBeUndefined();
			expect.soft(Object.keys(decoded)).toEqual([]);
		}),
	);

	it.effect("reports a default its schema refuses as the default's issue", () =>
		Effect.gen(function* () {
			const fields = { retryCount: Setting.NonNegativeInt.pipe(Setting.withDefault(-1)) };
			const error = yield* Effect.flip(Setting.decode(fields, {}));
			expect(error).toBeInstanceOf(Setting.SettingInputError);
			if (!(error instanceof Setting.SettingInputError)) return;
			expect(error.issues[0]?.message).toMatch(/^Invalid default: /);
		}),
	);

	it.effect.each([null, "retry-count=3", ["retryCount"]])(
		"refuses %j in place of an object",
		(input) =>
			Effect.gen(function* () {
				const error = yield* Effect.flip(Setting.decode(settings, input));
				expect(error).toEqual(
					new Setting.SettingInputError([
						{ path: [], message: "Expected an object of settings" },
					]),
				);
			}),
	);
});

describe("validators", () => {
	it.effect("calls a validator on its own `~standard` object, keeping its declared types", () =>
		Effect.gen(function* () {
			const field = Setting.String.pipe(Setting.withSchema(prefixed));
			expect.soft(field.schema).toBe(prefixed);
			expect.soft(yield* Setting.decode({ field }, { field: "v1" })).toEqual({ field: "v1" });
			const error = yield* Effect.flip(Setting.decode({ field }, { field: "1" }));
			expect
				.soft(error)
				.toHaveProperty("issues", [{ path: ["field"], message: "Expected v…" }]);
		}),
	);

	it.effect("waits for a promise from another realm", () =>
		Effect.gen(function* () {
			const field = Setting.String.pipe(Setting.withSchema(otherRealm));
			const fields = { field, list: Setting.Array(field) };
			const error = yield* Effect.flip(Setting.decode(fields, { field: "x", list: ["y"] }));
			expect(error).toHaveProperty("issues", [
				{ path: ["field"], message: "Refused in another realm" },
				{ path: ["list", 0], message: "Refused in another realm" },
			]);
		}),
	);

	it.effect("decodes through a thenable and a list of sync and async results", () =>
		Effect.gen(function* () {
			const field = Setting.String.pipe(Setting.withSchema(thenable));
			const list = Setting.Array(Setting.String.pipe(Setting.withSchema(asyncForB)));
			expect(
				yield* Setting.decode({ field, list }, { field: "x", list: ["a", "b", "a"] }),
			).toEqual({ field: "x!", list: ["a", "b", "a"] });
		}),
	);

	it.effect("decodes a hole in a sparse list as a missing element", () =>
		Effect.gen(function* () {
			const sparse: Array<string> = [];
			sparse[1] = "linux";
			const error = yield* Effect.flip(Setting.decode(settings, { platform: sparse }));
			expect(error).toBeInstanceOf(Setting.SettingInputError);
			if (!(error instanceof Setting.SettingInputError)) return;
			expect(error.issues.map((issue) => issue.path)).toEqual([["platform", 0]]);
		}),
	);

	it.effect("refuses a sparse default", () =>
		Effect.gen(function* () {
			const sparse: Array<string> = [];
			sparse[1] = "linux";
			const fields = {
				platform: Setting.Array(Setting.String).pipe(Setting.withDefault(sparse)),
			};
			expect(yield* Effect.flip(Setting.describe(fields))).toBeInstanceOf(
				Setting.SettingDefinitionError,
			);
		}),
	);
});

describe("list defaults", () => {
	it.effect("copies a list default, so changing the array passed in changes no setting", () =>
		Effect.gen(function* () {
			const given = ["linux"];
			const fields = {
				platform: Setting.Array(Setting.String).pipe(Setting.withDefault(given)),
			};
			given.push("windows");
			const [platform] = yield* Setting.describe(fields);
			expect.soft(platform?.default).toEqual(["linux"]);
			expect.soft(yield* Setting.decode(fields, {})).toEqual({ platform: ["linux"] });
		}),
	);

	it.effect("shows a list default that cannot be changed", () =>
		Effect.gen(function* () {
			const fields = {
				platform: Setting.Array(Setting.String).pipe(Setting.withDefault(["linux"])),
			};
			const [platform] = yield* Setting.describe(fields);
			expect.soft(platform?.default).toSatisfy(Object.isFrozen);
			expect.soft(fields.platform.fallback).toSatisfy(Object.isFrozen);
		}),
	);
});

describe("inherited defaults", () => {
	const preset = Setting.String.pipe(
		Setting.withSchema(Schema.Literals(["a", "b"])),
		Setting.withDefault("a"),
	);

	it("types an inherited default as what it may be once the choices change", () => {
		const replaced = preset.pipe(Setting.withSchema(Schema.Literals(["c", "d"])));
		expectTypeOf(replaced.fallback).toEqualTypeOf<string>();
		// @ts-expect-error The inherited default need not be one of the new choices.
		const stale: "c" | "d" = replaced.fallback;
		expect(stale).toBe("a");
	});

	it.effect("fails when an inherited default is not one of the new choices", () =>
		Effect.gen(function* () {
			const fields = { format: preset.pipe(Setting.withSchema(Schema.Literals(["c", "d"]))) };
			const error = yield* Effect.flip(Setting.decode(fields, {}));
			expect(error).toBeInstanceOf(Setting.SettingInputError);
			if (!(error instanceof Setting.SettingInputError)) return;
			expect(error.issues[0]?.message).toMatch(/^Invalid default: /);
		}),
	);

	it.effect("takes a default restated after the new choices", () =>
		Effect.gen(function* () {
			const fields = {
				format: preset.pipe(
					Setting.withSchema(Schema.Literals(["c", "d"])),
					Setting.withDefault("c"),
				),
			} satisfies Setting.Fields;
			expectTypeOf<Setting.Decoded<typeof fields>>().toEqualTypeOf<{
				readonly format: "c" | "d";
			}>();
			expect(yield* Setting.decode(fields, {})).toEqual({ format: "c" });
		}),
	);

	it("keeps the serialized type for a schema whose input is `any`", () => {
		const fields = { opaque: Setting.String.pipe(Setting.withSchema(anyInput)) };
		expectTypeOf<Setting.Inputs<typeof fields>>().toEqualTypeOf<{ readonly opaque?: string }>();
	});

	it("refuses `undefined` as a default", () => {
		const opaque = Setting.String.pipe(Setting.withSchema(anyInput));
		expect
			.soft(() =>
				// @ts-expect-error A default is a value; leave it out for none.
				Setting.String.pipe(Setting.withDefault(undefined)),
			)
			.toThrow(TypeError);
		expect
			.soft(() =>
				// @ts-expect-error A default is a value; leave it out for none.
				opaque.pipe(Setting.withDefault(undefined)),
			)
			.toThrow(TypeError);
	});

	it("keeps a list's element kind after a schema that accepts only an empty list", () => {
		const list = Setting.Array(Setting.String).pipe(Setting.withSchema(emptyOnly));
		expectTypeOf<Setting.Inputs<{ list: typeof list }>>().toEqualTypeOf<{
			readonly list?: ReadonlyArray<string>;
		}>();
		const numbers = Schema.Array(Schema.Number);
		// @ts-expect-error The list holds strings.
		expectTypeOf(list.pipe(Setting.withSchema(numbers))).not.toBeNever();
	});

	it("keeps a list's element kind after a schema whose elements are `any`", () => {
		const list = Setting.Array(Setting.String).pipe(
			Setting.withDefault(["x"]),
			Setting.withSchema(Schema.Array(Schema.Any)),
		);
		expectTypeOf(list.fallback).toEqualTypeOf<ReadonlyArray<string>>();
		type Written = Setting.Inputs<{ list: typeof list }>;
		expectTypeOf<Written>().toEqualTypeOf<{ readonly list?: ReadonlyArray<string> }>();
		// @ts-expect-error The list holds strings.
		expectTypeOf({ list: [42] } satisfies Written).not.toBeNever();
		const numbers = Schema.Array(Schema.Number);
		// @ts-expect-error The list holds strings.
		expectTypeOf(list.pipe(Setting.withSchema(numbers))).not.toBeNever();
	});

	it("keeps a list's element kind after a schema with `any` in one of its choices", () => {
		const either = Schema.Union([
			Schema.Tuple([Schema.Any]),
			Schema.Tuple([Schema.String, Schema.String]),
		]);
		const list = Setting.Array(Setting.String).pipe(
			Setting.withDefault(["x"]),
			Setting.withSchema(either),
		);
		expectTypeOf(list.fallback).toEqualTypeOf<ReadonlyArray<string>>();
		type Written = Setting.Inputs<{ list: typeof list }>;
		expectTypeOf<Written>().toEqualTypeOf<{
			readonly list?: readonly [string] | readonly [string, string];
		}>();
		// @ts-expect-error The list holds strings.
		expectTypeOf({ list: [42] } satisfies Written).not.toBeNever();
		const numbers = Schema.Array(Schema.Number);
		// @ts-expect-error The list holds strings.
		expectTypeOf(list.pipe(Setting.withSchema(numbers))).not.toBeNever();
	});

	it("keeps the length of a list schema whose elements are `any`", () => {
		const list = Setting.Array(Setting.String).pipe(
			Setting.withSchema(Schema.NonEmptyArray(Schema.Any)),
		);
		type Written = Setting.Inputs<{ list: typeof list }>;
		expectTypeOf<Written>().toEqualTypeOf<{ readonly list?: readonly [string, ...string[]] }>();
		// @ts-expect-error The list needs an element.
		expectTypeOf({ list: [] } satisfies Written).not.toBeNever();
		// @ts-expect-error The list holds strings.
		expectTypeOf({ list: [42] } satisfies Written).not.toBeNever();
	});

	it("refuses a list schema with another kind beside an `any` element", () => {
		const list = Setting.Array(Setting.String).pipe(Setting.withDefault(["x"]));
		const anyThenNumber = Schema.Tuple([Schema.Any, Schema.Number]);
		const numberThenAny = Schema.Tuple([Schema.Number, Schema.Any]);
		const anyThenNumbers = Schema.TupleWithRest(Schema.Tuple([Schema.Any]), [Schema.Number]);
		const eitherNumber = Schema.Union([
			Schema.Tuple([Schema.Any]),
			Schema.Tuple([Schema.Number]),
		]);
		// @ts-expect-error The list holds strings.
		expectTypeOf(list.pipe(Setting.withSchema(anyThenNumber))).not.toBeNever();
		// @ts-expect-error The list holds strings.
		expectTypeOf(list.pipe(Setting.withSchema(numberThenAny))).not.toBeNever();
		// @ts-expect-error The list holds strings.
		expectTypeOf(list.pipe(Setting.withSchema(anyThenNumbers))).not.toBeNever();
		// @ts-expect-error The list holds strings.
		expectTypeOf(list.pipe(Setting.withSchema(eitherNumber))).not.toBeNever();
	});

	it("narrows a list schema with a string beside an `any` element", () => {
		const anyThenString = Schema.Tuple([Schema.Any, Schema.String]);
		const anyThenLiteral = Schema.Tuple([Schema.Any, Schema.Literal("b")]);
		const anyThenStrings = Schema.TupleWithRest(Schema.Tuple([Schema.Literal("a")]), [
			Schema.Any,
		]);
		const pair = Setting.Array(Setting.String).pipe(Setting.withSchema(anyThenString));
		const literal = Setting.Array(Setting.String).pipe(Setting.withSchema(anyThenLiteral));
		const rest = Setting.Array(Setting.String).pipe(Setting.withSchema(anyThenStrings));
		type Written = Setting.Inputs<{
			pair: typeof pair;
			literal: typeof literal;
			rest: typeof rest;
		}>;
		expectTypeOf<Written>().toEqualTypeOf<{
			readonly pair?: readonly [string, string];
			readonly literal?: readonly [string, "b"];
			readonly rest?: readonly ["a", ...string[]];
		}>();
		// @ts-expect-error The second element is "b".
		expectTypeOf({ literal: ["x", "c"] } satisfies Written).not.toBeNever();
	});

	it("keeps the serialized type for a schema whose input is recursive", () => {
		type Json =
			| string
			| number
			| boolean
			| null
			| ReadonlyArray<Json>
			| { readonly [key: string]: Json };
		const json: StandardSchemaV1<Json, string> = {
			"~standard": {
				version: 1,
				vendor: "example",
				validate: (value) => ({ value: String(value) }),
			},
		};
		const fields = { document: Setting.String.pipe(Setting.withSchema(json)) };
		expectTypeOf<Setting.Inputs<typeof fields>>().toEqualTypeOf<{
			readonly document?: string;
		}>();
	});

	it("keeps the narrower choices of a schema without `any`", () => {
		const either = Schema.Union([
			Schema.Tuple([Schema.Literal("a")]),
			Schema.Tuple([Schema.String, Schema.String]),
		]);
		const list = Setting.Array(Setting.String).pipe(Setting.withSchema(either));
		expectTypeOf<Setting.Inputs<{ list: typeof list }>>().toEqualTypeOf<{
			readonly list?: readonly ["a"] | readonly [string, string];
		}>();
	});
});

describe("failures without issues", () => {
	it.effect("reports a setting and an element whose validator fails with no issue", () =>
		Effect.gen(function* () {
			const field = Setting.String.pipe(Setting.withSchema(silentFailure));
			const error = yield* Effect.flip(
				Setting.decode({ field, list: Setting.Array(field) }, { field: "x", list: ["y"] }),
			);
			expect(error).toHaveProperty("issues", [
				{ path: ["field"], message: "Invalid value" },
				{ path: ["list", 0], message: "Invalid value" },
			]);
		}),
	);

	it.effect("reports a default whose validator fails with no issue", () =>
		Effect.gen(function* () {
			const fields = {
				field: Setting.String.pipe(
					Setting.withSchema(silentFailure),
					Setting.withDefault("x"),
				),
			};
			const error = yield* Effect.flip(Setting.decode(fields, {}));
			expect(error).toHaveProperty("issues", [
				{ path: ["field"], message: "Invalid default: Invalid value" },
			]);
		}),
	);
});

describe("mutable list output", () => {
	it.effect("gives each decode its own array of a list default", () =>
		Effect.gen(function* () {
			const fields = {
				tags: Setting.Array(Setting.String).pipe(
					Setting.withSchema(sameList),
					Setting.withDefault(["linux"]),
				),
			};
			const first = yield* Setting.decode(fields, {});
			first.tags.push("windows");
			const second = yield* Setting.decode(fields, {});
			expect.soft(first.tags).toEqual(["linux", "windows"]);
			expect.soft(second.tags).toEqual(["linux"]);
			const [tags] = yield* Setting.describe(fields);
			expect.soft(tags?.default).toEqual(["linux"]);
			expect.soft(tags?.default).toSatisfy(Object.isFrozen);
		}),
	);

	it.effect("gives a written list its own array, frozen or not", () =>
		Effect.gen(function* () {
			const fields = {
				tags: Setting.Array(Setting.String).pipe(Setting.withSchema(sameList)),
			};
			const frozen = Object.freeze(["linux"]);
			const fromFrozen = yield* Setting.decode(fields, { tags: frozen });
			fromFrozen.tags?.push("windows");
			const written = ["linux"];
			const fromWritten = yield* Setting.decode(fields, { tags: written });
			fromWritten.tags?.push("windows");
			expect.soft(fromFrozen.tags).toEqual(["linux", "windows"]);
			expect.soft(frozen).toEqual(["linux"]);
			expect.soft(written).toEqual(["linux"]);
		}),
	);
});

describe("descriptions", () => {
	it.effect("shows each setting under its kebab-case option, in declaration order", () =>
		Effect.gen(function* () {
			const described = yield* Setting.describe(settings);
			expect(described.map(({ name, option }) => [name, option])).toEqual([
				["retryCount", "retry-count"],
				["verifyTls", "verify-tls"],
				["python", "python"],
				["platform", "platform"],
				["sizeLimit", "size-limit"],
				["token", "token"],
			]);
		}),
	);

	it.effect("states the serialized type and default without running a validator", () =>
		Effect.gen(function* () {
			const described = yield* Setting.describe(settings);
			expect.soft(described[0]).toEqual({
				name: "retryCount",
				option: "retry-count",
				hint: { type: "integer" },
				description: "Retries after a failed request",
				secret: false,
				default: 3,
			});
			expect.soft(described[3]?.hint).toEqual({ type: "array", items: { type: "string" } });
		}),
	);

	it.effect("leaves out a secret's default", () =>
		Effect.gen(function* () {
			const fields = {
				token: Setting.String.pipe(Setting.withDefault("hunter2"), Setting.secret),
			};
			const [token] = yield* Setting.describe(fields);
			expect.soft(token?.secret).toBe(true);
			expect.soft(token).not.toHaveProperty("default");
			expect.soft(JSON.stringify(token)).not.toContain("hunter2");
		}),
	);
});

describe("names", () => {
	it.effect.each<{ readonly fields: Setting.Fields; readonly names: ReadonlyArray<string> }>([
		{
			fields: { retryCount: Setting.Int, "retry-count": Setting.Int },
			names: ["retryCount", "retry-count"],
		},
		{ fields: { retryURL: Setting.String }, names: ["retryURL"] },
		{ fields: { Retry: Setting.Int }, names: ["Retry"] },
		{ fields: { retry_count: Setting.Int }, names: ["retry_count"] },
	])("refuses $names", ({ fields, names }) =>
		Effect.gen(function* () {
			const described = yield* Effect.flip(Setting.describe(fields));
			const decoded = yield* Effect.flip(Setting.decode(fields, {}));
			expect.soft(described).toBeInstanceOf(Setting.SettingDefinitionError);
			expect.soft(described).toEqual(decoded);
			expect.soft(described).toHaveProperty("names", names);
		}),
	);

	it.effect("accepts a spread that names a key again, which replaces it", () =>
		Effect.gen(function* () {
			const fields = { ...network, retryCount: Setting.Int } satisfies Setting.Fields;
			expect((yield* Setting.describe(fields)).map((field) => field.name)).toEqual([
				"retryCount",
				"verifyTls",
			]);
		}),
	);

	it.effect("refuses a default that does not serialize as its hint", () =>
		Effect.gen(function* () {
			const fields = { limit: Setting.Int.pipe(Setting.withDefault(Number.NaN)) };
			expect(yield* Effect.flip(Setting.describe(fields))).toBeInstanceOf(
				Setting.SettingDefinitionError,
			);
		}),
	);
});

describe("path and inputSchema", () => {
	it.effect("conceals a rejected list item even if a later validator throws", () =>
		Effect.gen(function* () {
			const item: StandardSchemaV1<string, string> = {
				"~standard": {
					version: 1,
					vendor: "test",
					validate: (value) => {
						if (value === "first-marker") return Promise.reject(new Error(value));
						throw new Error(String(value));
					},
				},
			};
			const token = Setting.Array(Setting.String.pipe(Setting.withSchema(item))).pipe(
				Setting.secret,
			);
			const values = ["first-marker", "second-marker"];
			expect(yield* Setting.validateInput(token, values)).toEqual([
				{ path: [], message: "Invalid value" },
			]);
			const error = yield* Effect.flip(Setting.decode({ token }, { token: values }));
			expect(error).toMatchObject({
				issues: [{ path: ["token"], message: "Invalid value" }],
			});
		}),
	);

	it("requires both the serialized kind and a broader codec's refinement", () => {
		const positive = Setting.Int.pipe(
			Setting.withSchema(Schema.Number.check(Schema.isGreaterThan(0))),
		);
		const decode = Schema.decodeUnknownSync(Setting.inputSchema(positive));
		expect(decode(2)).toBe(2);
		expect(() => decode(0)).toThrow(Error);
		expect(() => decode(1.5)).toThrow(Error);
	});

	it.effect(
		"marks string and string-list settings as paths and preserves the flag through modifiers",
		() =>
			Effect.gen(function* () {
				const fields = {
					file: Setting.String.pipe(
						Setting.path,
						Setting.withDefault("./requirements.txt"),
						Setting.withDescription("Requirements file"),
					),
					extraFiles: Setting.Array(Setting.String).pipe(
						Setting.path,
						Setting.withDefault([]),
					),
					secretFile: Setting.String.pipe(Setting.path, Setting.secret),
					label: Setting.String,
				} satisfies Setting.Fields;
				const described = yield* Setting.describe(fields);
				expect.soft(described[0]).toEqual({
					name: "file",
					option: "file",
					hint: { type: "string" },
					description: "Requirements file",
					secret: false,
					path: true,
					default: "./requirements.txt",
				});
				expect.soft(described[1]?.path).toBe(true);
				expect.soft(described[2]?.path).toBe(true);
				expect.soft(described[2]?.secret).toBe(true);
				expect.soft(described[3]).not.toHaveProperty("path");
			}),
	);

	it("refuses Setting.path on non-string settings and array items", () => {
		expect
			.soft(() =>
				// @ts-expect-error Only string or string-list settings can be paths.
				Setting.Int.pipe(Setting.path),
			)
			.toThrow(TypeError);
		expect
			.soft(() =>
				// @ts-expect-error Only string or string-list settings can be paths.
				Setting.Boolean.pipe(Setting.path),
			)
			.toThrow(TypeError);
		expect
			.soft(() =>
				// @ts-expect-error Only string or string-list settings can be paths.
				Setting.Array(Setting.Int).pipe(Setting.path),
			)
			.toThrow(TypeError);
		expect.soft(() => Setting.Array(Setting.String.pipe(Setting.path))).toThrow(TypeError);
	});

	it("exposes Effect schemas for built-in and Effect-validated settings and hint fallbacks for opaque validators", () => {
		const nonNegative = Setting.inputSchema(Setting.NonNegativeInt);
		expect.soft(Schema.is(nonNegative)(0)).toBe(true);
		expect.soft(Schema.is(nonNegative)(-1)).toBe(false);

		const format = Setting.inputSchema(
			Setting.String.pipe(
				Setting.withSchema(Schema.Literals(["wheel", "sdist"])),
				Setting.withDescription("Artifact format"),
			),
		);
		expect.soft(Schema.is(format)("wheel")).toBe(true);
		expect.soft(Schema.is(format)("egg")).toBe(false);

		const opaque = Setting.inputSchema(Setting.String.pipe(Setting.withSchema(pythonVersion)));
		expect.soft(Schema.is(opaque)("3.12")).toBe(true);
		expect.soft(Schema.is(opaque)(312)).toBe(false);

		const transformed = Setting.inputSchema(
			Setting.String.pipe(
				Setting.withSchema(Schema.NumberFromString.check(Schema.isFinite())),
			),
		);
		expect.soft(Schema.decodeUnknownSync(transformed)("025")).toBe(25);
		expect.soft(() => Schema.decodeUnknownSync(transformed)("abc")).toThrow(Error);
	});
});

describe("groups", () => {
	it.effect("describes a setting's group only when it names one", () =>
		Effect.gen(function* () {
			const [grouped, plain] = yield* Setting.describe({
				vendored: Setting.Boolean.pipe(Setting.withGroup("Vendoring")),
				mirror: Setting.String,
			});
			expect.soft(grouped?.group).toBe("Vendoring");
			expect.soft(plain).not.toHaveProperty("group");
		}),
	);

	it.each([Setting.Group.Registry, "Vendoring", "x".repeat(32)])("accepts %j", (group) => {
		expect(() => Setting.validateGroup(group)).not.toThrow();
	});

	it.each([
		["an empty name", "", "nonempty"],
		["a leading space", " deps", "no space"],
		["a trailing space", "deps ", "no space"],
		["a long name", "x".repeat(33), "longer than 32"],
		["a core group in another case", "Selection", 'as "selection"'],
		["a name that is no string", 3, "nonempty"],
	])("refuses %s", (_case, group, message) => {
		expect(() => Setting.validateGroup(group)).toThrow(message);
	});

	it("refuses a bad group when the setting is declared", () => {
		expect(() => Setting.withGroup("Registry")).toThrow(TypeError);
	});

	it.effect("refuses a bad group on a setting built without withGroup", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				Setting.describe({ mirror: { ...Setting.String, group: "Registry" } }),
			);
			expect.soft(error.message).toContain('as "registry"');
			expect(error.message).toContain('"mirror"');
		}),
	);
});
