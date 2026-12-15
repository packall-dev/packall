import { NodePath } from "@effect/platform-node";
import { describe, expect, it, vi } from "@effect/vitest";
import { Ajv2020 } from "ajv/dist/2020.js";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { systemError } from "effect/PlatformError";
import * as Schema from "effect/Schema";
import type { StandardSchemaV1 } from "effect/StandardSchema";

import { allPlatforms, DEFAULT_PREFLIGHT_TIMEOUT } from "@packall/core";
import { Host, projectRunInputs } from "@packall/host";
import { userConfigDir, userConfigLocations } from "@packall/host/node";
import { Plugin, Setting } from "@packall/plugin";
import { configOutput } from "../src/cli/config-output.js";

const forbidden = vi.fn<() => never>(() => {
	throw new Error("Plugin hook must not run during config resolution");
});

// Async Standard Schema validator with no Effect Schema introspection.
const pythonVersion: StandardSchemaV1<string, string> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate: async (value) =>
			typeof value === "string" && /^3\.\d+$/.test(value)
				? { value }
				: { issues: [{ message: "Use a Python version such as 3.12" }] },
	},
};

// Validator that echoes the rejected value in both path and message.
const echoingSecret: StandardSchemaV1<string, string> = {
	"~standard": {
		version: 1,
		vendor: "test",
		validate: (value) =>
			value === "valid-secret" || value === "secret-default"
				? { value }
				: {
						issues: [
							{
								path: [String(value)],
								message: `Rejected secret ${String(value)}`,
							},
						],
					},
	},
};

const alpha = Plugin.make({
	id: "alpha",
	version: "1.0.0",
	description: "Custom engine alpha",
	rules: forbidden,
	registry: forbidden,
	harness: ["prod", "platforms", "retries"],
	settings: {
		prod: Setting.Boolean,
		native: Setting.Boolean,
		token: Setting.String.pipe(
			Setting.withSchema(echoingSecret),
			Setting.withDefault("secret-default"),
			Setting.secret,
		),
	},
	experimental: [{ id: "native", settings: ["native"] }],
});

const beta = Plugin.make({
	id: "beta",
	version: "2.0.0",
	description: "Custom engine beta",
	rules: forbidden,
	registry: forbidden,
	settings: {
		file: Setting.String.pipe(Setting.path),
		extraFiles: Setting.Array(Setting.String).pipe(Setting.path),
		platform: Setting.Array(Setting.String),
		python: Setting.String.pipe(Setting.withSchema(pythonVersion)),
		sizeLimit: Setting.String.pipe(
			Setting.withSchema(Schema.NumberFromString.check(Schema.isFinite())),
		),
		preview: Setting.Boolean,
		locked: Setting.Boolean.pipe(Setting.withDefault(false)),
	},
	experimental: [{ id: "preview", settings: ["preview"] }],
});

const gamma = Plugin.make({
	id: "gamma",
	version: "3.0.0",
	description: "Custom manager gamma",
	prepareBundle: forbidden,
	settings: {
		cacheDir: Setting.String.pipe(Setting.path, Setting.withDefault("./.cache")),
		platform: Setting.Array(Setting.String),
	},
});

const makeHost = (overrides: Partial<Host.Config> = {}) =>
	Host.make({
		toolVersion: "1.0.0",
		default: "alpha",
		plugins: [
			["alpha", alpha, { aliases: ["al"] }],
			["beta", beta, { aliases: ["be"], experimental: true }],
			["gamma", gamma],
		],
		...overrides,
	});

type VirtualFsOptions = {
	readonly files: Readonly<Record<string, string>>;
	readonly directories?: readonly string[];
	readonly unreadable?: readonly string[];
	readonly inaccessible?: string;
	readonly onExists?: (filePath: string) => void;
	readonly onRead?: (filePath: string) => void;
};

const memoryFs = ({
	files,
	directories = [],
	unreadable = [],
	inaccessible,
	onExists,
	onRead,
}: VirtualFsOptions) => {
	const dirSet = new Set(directories);
	const unreadableSet = new Set(unreadable);
	return Layer.merge(
		Path.layer,
		FileSystem.layerNoop({
			exists: (filePath) => {
				onExists?.(filePath);
				if (filePath === inaccessible) {
					return Effect.fail(
						systemError({
							_tag: "PermissionDenied",
							module: "FileSystem",
							method: "exists",
						}),
					);
				}
				return Effect.succeed(Object.hasOwn(files, filePath) || dirSet.has(filePath));
			},
			readFileString: (filePath) => {
				onRead?.(filePath);
				if (unreadableSet.has(filePath) || dirSet.has(filePath)) {
					return Effect.fail(
						systemError({
							_tag: "PermissionDenied",
							module: "FileSystem",
							method: "readFileString",
						}),
					);
				}
				if (!Object.hasOwn(files, filePath)) {
					return Effect.fail(
						systemError({
							_tag: "NotFound",
							module: "FileSystem",
							method: "readFileString",
						}),
					);
				}
				return Effect.succeed(files[filePath] ?? "");
			},
		}),
	);
};

const custom = <S extends Setting.Fields>(settings: S) =>
	Plugin.make({
		id: "custom",
		version: "1.0.0",
		description: "Custom manager",
		prepareBundle: forbidden,
		settings,
	});

const resolveFile = (host: ReturnType<typeof makeHost>, input: unknown) =>
	host
		.resolveConfig({ cwd: "/repo", config: "sub/cfg.json" })
		.pipe(Effect.provide(memoryFs({ files: { "/repo/sub/cfg.json": JSON.stringify(input) } })));

const numericOrAuto = (numeric: Schema.Codec<number, string>) =>
	Setting.String.pipe(
		Setting.withSchema(Schema.Union([numeric, Schema.Literal("auto")], { mode: "oneOf" })),
	);

describe("Host.make configSchema", () => {
	it.effect("accepts transformed union inputs without relaxing exact overlaps", () =>
		Effect.gen(function* () {
			const numeric = Schema.NumberFromString.check(Schema.isFinite());
			const item = numericOrAuto(numeric);
			const deferred = numericOrAuto(Schema.suspend(() => numeric));
			const exclusive = Setting.String.pipe(
				Setting.withSchema(
					Schema.Union([Schema.String, Schema.Literal("both")], { mode: "oneOf" }),
				),
			);
			const host = makeHost({
				settings: {
					limit: item.pipe(Setting.withDefault("auto")),
					limits: Setting.Array(item).pipe(Setting.withDefault(["auto"])),
					deferred: deferred.pipe(Setting.withDefault("auto")),
					deferredList: Setting.Array(deferred).pipe(Setting.withDefault(["auto"])),
					label: Setting.String.pipe(
						Setting.withSchema(
							Schema.Union([Schema.String, Schema.Number], { mode: "oneOf" }),
						),
					),
					digits: Setting.String.pipe(
						Setting.withSchema(
							Schema.Union([Schema.String, Schema.BigInt], { mode: "oneOf" }),
						),
						Setting.withDefault("10"),
					),
					symbol: Setting.String.pipe(
						Setting.withSchema(
							Schema.Union([Schema.String, Schema.Symbol], { mode: "oneOf" }),
						),
						Setting.withDefault("Symbol(example)"),
					),
					exclusive,
					exclusiveList: Setting.Array(exclusive),
				},
			});
			const schema = host.configSchema();
			expect(schema).toMatchObject({
				properties: {
					limit: { default: "auto" },
					limits: { default: ["auto"] },
					deferred: { default: "auto" },
					deferredList: { default: ["auto"] },
					digits: { default: "10" },
					symbol: { default: "Symbol(example)" },
				},
			});
			const validate = new Ajv2020({ strictTypes: true }).compile(schema);
			for (const input of [
				{ limit: "auto" },
				{ limits: ["auto"] },
				{ limit: "10", limits: ["10"] },
				{ deferred: "auto" },
				{ deferredList: ["auto"] },
				{ deferred: "10", deferredList: ["10"] },
				{ digits: "10" },
				{ symbol: "Symbol(example)" },
				{ label: "NaN" },
				{ exclusive: "one", exclusiveList: ["one"] },
			]) {
				yield* resolveFile(host, input);
				expect.soft(validate(input)).toBe(true);
			}
			for (const input of [
				{ limit: 10 },
				{ limits: [10] },
				{ deferred: 10 },
				{ deferredList: [10] },
				{ digits: 10 },
				{ symbol: 10 },
				{ label: 10 },
				{ exclusive: "both" },
				{ exclusiveList: ["both"] },
			]) {
				expect((yield* Effect.flip(resolveFile(host, input))).code).toBe("validation");
				expect.soft(validate(input)).toBe(false);
			}
		}),
	);

	it("keeps public numeric choices and defaults independent of secret fields", () => {
		const count = Setting.Int.pipe(Setting.withSchema(Schema.Literals([987654, 12])));
		const schema = makeHost({
			settings: {
				count,
				privateCount: count.pipe(Setting.withDefault(987654), Setting.secret),
				privateZero: Setting.Int.pipe(Setting.withDefault(0), Setting.secret),
				privateFlag: Setting.Boolean.pipe(Setting.withDefault(false), Setting.secret),
				zero: Setting.Int.pipe(Setting.withDefault(0)),
				flag: Setting.Boolean.pipe(Setting.withDefault(false)),
			},
		}).configSchema();
		expect(schema).toMatchObject({
			properties: {
				count: { enum: [987654, 12] },
				privateCount: { type: "integer", writeOnly: true },
				zero: { default: 0 },
				flag: { default: false },
			},
		});
		expect(schema).not.toHaveProperty("properties.privateCount.enum");
		for (const field of ["privateCount", "privateZero", "privateFlag"])
			expect(schema).not.toHaveProperty(`properties.${field}.default`);
	});

	it("isolates recursive and unrepresentable codecs from other fields", () => {
		const url = "https://example.invalid/?local-only";
		type Nested = string | readonly Nested[];
		const recursive: Schema.Codec<Nested> = Schema.Union([
			Schema.Literal(url),
			Schema.suspend(() => Schema.Array(recursive)),
		]);
		const shared = Setting.String.pipe(Setting.withSchema(recursive));
		const host = makeHost({
			settings: {
				index: shared.pipe(Setting.withDefault(url)),
				other: shared,
				wide: Setting.String.pipe(
					Setting.withSchema(
						Schema.Union([
							Schema.String,
							Schema.Struct({ [Symbol.for("x")]: Schema.String }),
						]),
					),
				),
				mode: Setting.String.pipe(Setting.withSchema(Schema.Literals(["one", "two"]))),
			},
		});
		const schema = host.configSchema();
		expect(JSON.stringify(schema)).not.toContain("local-only");
		const accepts = new Ajv2020().compile(schema);
		expect(accepts({ index: url, other: url, wide: "ok", mode: "one" })).toBe(true);
		expect(accepts({ wide: 1 })).toBe(false);
		expect(accepts({ mode: "unknown" })).toBe(false);
	});

	it.effect("matches file validation for encoded fields, overrides and selectors", () =>
		Effect.gen(function* () {
			const digits = Schema.String.check(Schema.isPattern(/^[0-9]+$/u)).pipe(
				Schema.decodeTo(Schema.NumberFromString),
			);
			const defaults = vi.fn<() => "ok">(() => "ok");
			const settings = {
				constructor: Setting.String.pipe(
					Setting.withSchema(Schema.Literals(["one", "two"])),
				),
				toString: Setting.String.pipe(
					Setting.withSchema(digits),
					Setting.withDefault("025"),
				),
				items: Setting.Array(Setting.String.pipe(Setting.withSchema(digits))),
				count: Setting.Int.pipe(
					Setting.withSchema(Schema.Number.check(Schema.isGreaterThan(-1))),
					Setting.withDefault(0),
				),
				enabled: Setting.Boolean.pipe(Setting.withDefault(false)),
				mode: Setting.String.pipe(
					Setting.withSchema(
						Schema.Literal("ok").pipe(
							Schema.withDecodingDefaultKey(Effect.sync(defaults)),
						),
					),
				),
			};
			const host = makeHost({
				settings,
				experimentalPolicy: "deny",
				overrides: [
					["alpha", custom(settings)],
					["beta", custom({})],
				],
			});
			const schema = host.configSchema();
			expect(schema).toMatchObject({
				$schema: "https://json-schema.org/draft/2020-12/schema",
				properties: {
					experimentalPolicy: { enum: ["warn", "deny"], default: "deny" },
					experimental: {
						type: "array",
						items: { pattern: expect.any(String) },
						default: [],
						description: expect.stringContaining("future"),
					},
					plugins: {
						properties: {
							alpha: {
								description: "Custom manager",
								properties: {
									toString: { type: "string", default: "025" },
									count: { type: "integer", default: 0 },
									enabled: { default: false },
									mode: { enum: ["ok"] },
								},
							},
						},
					},
				},
			});
			expect(schema).not.toHaveProperty("properties.mode.default");
			const validate = new Ajv2020({ ownProperties: true, strictTypes: true }).compile(
				schema,
			);
			for (const input of [
				{},
				{ plugins: { alpha: {}, beta: {} } },
				{
					$schema: "./local.json",
					prod: false,
					retries: 0,
					platform: [],
					experimentalPolicy: "warn",
					experimental: ["*", "alpha", "beta:*", "alpha:native"],
				},
				{
					constructor: "one",
					toString: "025",
					plugins: {
						alpha: {
							constructor: "two",
							toString: "007",
							items: ["01"],
							count: 0,
							enabled: false,
						},
					},
				},
			]) {
				expect(validate(input)).toBe(true);
				yield* resolveFile(host, input);
			}
			for (const input of [
				null,
				[],
				{ unknown: true },
				{ $schema: 42 },
				{ prod: 0 },
				{ retries: -1 },
				{ retries: 1.5 },
				{ requestTimeoutMs: 0 },
				{ requestTimeoutMs: 2 ** 31 },
				{ experimentalPolicy: "off" },
				{ experimental: ["*:preview"] },
				{ experimental: ["alpha:x*"] },
				{ experimental: [""] },
				{ constructor: "other" },
				{ toString: 25 },
				{ toString: "no" },
				{ items: ["x"] },
				{ mode: "other" },
				{ count: 0.1 },
				{ count: -1 },
				{ count: 2 ** 53 },
				{ count: "NaN" },
				{ plugins: [] },
				{ plugins: { al: {} } },
				{ plugins: { custom: {} } },
				{ plugins: { beta: { old: 0 } } },
				{ plugins: { alpha: { native: true } } },
				{ plugins: { alpha: { toString: 2 } } },
				{ plugins: { alpha: { constructor: 0 } } },
			]) {
				expect(validate(input)).toBe(false);
				expect((yield* Effect.flip(resolveFile(host, input))).code).toBe("validation");
			}
			expect(defaults).not.toHaveBeenCalled();
		}),
	);

	it("uses static hints without running opaque validators or publishing sensitive metadata", () => {
		const validate = vi.fn<(typeof pythonVersion)["~standard"]["validate"]>(
			pythonVersion["~standard"].validate,
		);
		const opaque: StandardSchemaV1<string, string> = {
			"~standard": { ...pythonVersion["~standard"], validate },
		};
		const secret = Setting.Array(
			Setting.String.pipe(
				Setting.withSchema(
					Schema.Literal("private-choice").annotate({
						identifier: "private-id",
						examples: ["private-choice"],
					}),
				),
			),
		).pipe(
			Setting.secret,
			Setting.withDefault(["private-choice"]),
			Setting.withDescription("Access keys"),
		);
		const host = makeHost({
			settings: {
				secret,
				index: Setting.String.pipe(Setting.withDefault("https://user:private-key@host/")),
				python: Setting.String.pipe(
					Setting.withSchema(opaque),
					Setting.withDescription("Python version"),
				),
				versions: Setting.Array(Setting.String.pipe(Setting.withSchema(opaque))),
				labels: Setting.Array(
					Setting.String.pipe(
						Setting.withSchema(
							Schema.String.annotate({
								default: "private-default",
								examples: ["private-example"],
								description: "private-note",
							}),
						),
					),
				),
			},
			overrides: [
				[
					"alpha",
					custom({
						secret,
						echo: Setting.String.pipe(Setting.withDescription("Use private-choice")),
					}),
				],
			],
		});
		const schema = host.configSchema();
		expect(JSON.stringify(schema)).not.toContain("private-");
		expect(schema).toMatchObject({
			properties: {
				secret: {
					type: "array",
					items: { type: "string" },
					description: "Access keys",
					writeOnly: true,
				},
				python: { type: "string", description: "Python version" },
				plugins: { properties: { alpha: { properties: { secret: { writeOnly: true } } } } },
			},
		});
		const accepts = new Ajv2020().compile(schema);
		expect(accepts({ python: "3.10", versions: ["3.11"] })).toBe(true);
		expect(accepts({ python: 3.1 })).toBe(false);
		expect(accepts({ versions: [3.1] })).toBe(false);
		expect(validate).not.toHaveBeenCalled();
	});
});

describe("Host.make configInputSchema", () => {
	it.effect("keeps omitted fields absent even when their codecs have decoding defaults", () =>
		Effect.gen(function* () {
			const defaults = vi.fn<(value: string) => string>((value) => value);
			const field = (value: string) =>
				Setting.String.pipe(
					Setting.withSchema(
						Schema.String.check(Schema.isMinLength(3)).pipe(
							Schema.withDecodingDefaultKey(Effect.sync(() => defaults(value))),
						),
					),
				);
			const settings = {
				tag: field("").pipe(Setting.withDefault("valid")),
				token: field("codec-secret").pipe(Setting.secret),
			};
			const host = makeHost({ settings, plugins: [["alpha", custom(settings)]] });
			const decode = Schema.decodeUnknownSync(host.configInputSchema, {
				onExcessProperty: "error",
			});
			const empty = { plugins: { alpha: {} } };
			const resolved = yield* resolveFile(host, empty);
			expect(resolved.harness["tag"]).toBe("valid");
			expect(resolved.harness).not.toHaveProperty("token");
			expect(resolved.plugins["alpha"]).toEqual({ tag: "valid" });
			expect(decode({})).toEqual({});
			expect(decode(empty)).toEqual(empty);
			const supplied = { tag: "present", plugins: { alpha: { tag: "present" } } };
			expect.soft(decode(supplied)).toEqual(supplied);
			expect.soft(defaults).not.toHaveBeenCalled();
			const explicit = { tag: "other", token: "provided" };
			const input = { ...explicit, plugins: { alpha: explicit } };
			expect(decode(input)).toEqual(input);
			const loaded = yield* resolveFile(host, input);
			expect(loaded.harness).toMatchObject(explicit);
			expect(loaded.plugins["alpha"]).toEqual(explicit);
			for (const value of [
				{ tag: "" },
				{ token: "" },
				{ plugins: { alpha: { tag: "" } } },
				{ plugins: { alpha: { token: "" } } },
			]) {
				expect(() => decode(value)).toThrow(Error);
				expect((yield* Effect.flip(resolveFile(host, value))).code).toBe("validation");
			}
		}),
	);

	it.effect("accepts only empty objects when an active plugin has no fields", () =>
		Effect.gen(function* () {
			const empty = custom({});
			for (const host of [
				makeHost({ plugins: [["alpha", empty]] }),
				makeHost({ overrides: [["alpha", empty]] }),
			]) {
				const decode = Schema.decodeUnknownSync(host.configInputSchema, {
					onExcessProperty: "error",
				});
				const valid = { plugins: { alpha: {} } };
				expect(decode(valid)).toEqual(valid);
				expect((yield* resolveFile(host, valid)).plugins["alpha"]).toEqual({});
				for (const value of [19, [], { arbitrary: true }, { prod: true }, null]) {
					const input = { plugins: { alpha: value } };
					expect.soft(() => decode(input)).toThrow();
					expect((yield* Effect.flip(resolveFile(host, input))).code).toBe("validation");
				}
			}
		}),
	);

	it.effect("keeps serialized kinds and constraints from Effect Standard Schema adapters", () =>
		Effect.gen(function* () {
			const integer = Setting.Int.pipe(Setting.withSchema(Schema.Number));
			const host = makeHost({
				settings: {
					count: integer,
					counts: Setting.Array(integer),
					label: Setting.String.pipe(Setting.withSchema(Schema.Unknown)),
					mode: Setting.String.pipe(
						Setting.withSchema(Schema.toStandardSchemaV1(Schema.Literal("ok"))),
					),
				},
			});
			const decode = Schema.decodeUnknownSync(host.configInputSchema, {
				onExcessProperty: "error",
			});
			const valid = { count: 0, counts: [2], label: "text", mode: "ok" };
			expect(decode(valid)).toEqual(valid);
			expect((yield* resolveFile(host, valid)).harness).toMatchObject(valid);
			for (const input of [
				{ count: 1.5 },
				{ counts: [1.5] },
				{ label: 42 },
				{ mode: "bad" },
			]) {
				expect.soft(() => decode(input)).toThrow();
				expect((yield* Effect.flip(resolveFile(host, input))).code).toBe("validation");
			}
		}),
	);

	it.effect("treats prototype names as absent unless explicitly supplied", () =>
		Effect.gen(function* () {
			const settings = { constructor: Setting.String, toString: Setting.String };
			const host = makeHost({ settings, plugins: [["alpha", custom(settings)]] });
			const decode = Schema.decodeUnknownSync(host.configInputSchema, {
				onExcessProperty: "error",
			});
			const input = { plugins: { alpha: {} } };
			const resolved = yield* resolveFile(host, input);
			for (const record of [
				resolved.harness,
				resolved.sources.harness,
				resolved.plugins["alpha"],
				resolved.sources.plugins["alpha"],
				resolved.layers[0]?.plugins["alpha"],
			]) {
				expect.soft(record?.constructor).toBeUndefined();
				expect.soft(record?.toString).toBeUndefined();
			}
			expect(decode(input)).toEqual(input);
			const explicit = { constructor: "a", plugins: { alpha: { toString: "b" } } };
			expect(decode(explicit)).toEqual(explicit);
			expect((yield* resolveFile(host, explicit)).plugins["alpha"]?.toString).toBe("b");
		}),
	);

	it("composes a closed serialized Effect schema from registered harness and plugin fields", () => {
		const host = makeHost({
			settings: {
				outDir: Setting.String.pipe(Setting.path, Setting.withDefault("./bundle")),
			},
		});
		const decode = Schema.decodeUnknownSync(host.configInputSchema, {
			onExcessProperty: "error",
		});

		expect(
			decode({
				$schema: "https://packall.vercel.app/schemas/1.0.0/config.json",
				prod: false,
				platform: [],
				requestTimeoutMs: 5_000,
				retries: 0,
				registryFallback: false,
				experimentalPolicy: "deny",
				experimental: ["beta", "alpha:*", "*"],
				outDir: "./out",
				plugins: {
					alpha: { prod: true },
					beta: { file: "./requirements.txt", sizeLimit: "025", python: "3.10" },
				},
			}),
		).toBeDefined();

		for (const invalid of [
			{ unknownTop: true },
			{ retries: -1 },
			{ retries: 1.5 },
			{ requestTimeoutMs: 0 },
			{ prod: "false" },
			{ experimentalPolicy: "off" },
			{ experimental: ["*:preview"] },
			{ experimental: ["beta:pre*"] },
			{ plugins: { cargo: { locked: true } } },
			{ plugins: { be: { locked: true } } },
			{ plugins: { alpha: { unknownSetting: 1 } } },
			{ plugins: { beta: { sizeLimit: "not-a-number" } } },
		]) {
			expect(() => decode(invalid)).toThrow(Error);
		}

		const jsonSchema = Schema.toJsonSchemaDocument(host.configInputSchema);
		expect(jsonSchema.schema).toBeDefined();
	});

	it("rejects reserved or malformed host settings at Host.make", () => {
		const invalidSettings: ReadonlyArray<Setting.Fields> = [
			{ $schema: Setting.String },
			{ plugins: Setting.String },
			{ prod: Setting.Boolean },
			{ experimentalPolicy: Setting.String },
			{ "request-timeout-ms": Setting.Int },
			{ outDir: Setting.String, "out-dir": Setting.String },
		];
		for (const settings of invalidSettings) {
			expect(() => makeHost({ settings })).toThrow(Error);
		}
		expect(() => makeHost({ settings: { bad: {} as unknown as Setting.Field } })).toThrow(
			TypeError,
		);
	});
});

describe("Host.resolveConfig discovery, --config and --no-config", () => {
	it.effect("walks past missing markers but stops before outer config on failed probes", () =>
		Effect.gen(function* () {
			const host = makeHost();
			const files = { "/outer/packall.config.json": '{"experimental":["*"]}' };
			const directories = ["/outer/.git"];
			const resolve = host.resolveConfig({ cwd: "/outer/repo/sub" });
			const found = yield* resolve.pipe(Effect.provide(memoryFs({ files, directories })));
			expect(found.harness.experimental).toEqual(["*"]);
			const onRead = vi.fn<(filePath: string) => void>();
			const onExists = vi.fn<(filePath: string) => void>();
			const inaccessible = "/outer/repo/.git";
			const result = yield* Effect.result(
				resolve.pipe(
					Effect.provide(
						memoryFs({ files, directories, inaccessible, onRead, onExists }),
					),
				),
			);
			expect.soft(onRead).not.toHaveBeenCalled();
			expect.soft(onExists).not.toHaveBeenCalledWith("/outer/.git");
			expect(result).toMatchObject({
				_tag: "Failure",
				failure: { code: "read_failed", source: "project", filePath: inaccessible },
			});
		}),
	);

	it.effect(
		"discovers defaults, user config, nearest project config up to .git root, and CLI overrides",
		() =>
			Effect.gen(function* () {
				const host = makeHost();
				const resolved = yield* host
					.resolveConfig({
						cwd: "/repo/app",
						userConfigDir: "/home/alice/.config",
						cli: {
							prod: false,
							retries: 0,
							platform: [],
							plugins: {
								beta: { platform: ["windows"] },
							},
						},
					})
					.pipe(
						Effect.provide(
							memoryFs({
								directories: ["/repo/.git"],
								files: {
									"/home/alice/.config/packall/packall.config.json":
										JSON.stringify({
											prod: true,
											retries: 4,
											platform: ["linux"],
											plugins: { alpha: { prod: true } },
										}),
									"/repo/packall.config.json": JSON.stringify({
										$schema:
											"https://packall.vercel.app/schemas/1.0.0/config.json",
										experimentalPolicy: "deny",
										experimental: ["beta", "alpha:*"],
										platform: ["macos"],
										plugins: { beta: { file: "./requirements.txt" } },
									}),
								},
							}),
						),
					);

				expect
					.soft(resolved.schema)
					.toBe("https://packall.vercel.app/schemas/1.0.0/config.json");
				expect.soft(resolved.harness).toEqual({
					prod: false,
					platform: [],
					requestTimeoutMs: DEFAULT_PREFLIGHT_TIMEOUT,
					retries: 0,
					registryFallback: false,
					experimentalPolicy: "deny",
					experimental: ["beta", "alpha:*"],
				});
				expect.soft(resolved.plugins).toEqual({
					alpha: { prod: true },
					beta: {
						file: "/repo/requirements.txt",
						platform: ["windows"],
						locked: false,
					},
					gamma: { cacheDir: "/repo/app/.cache" },
				});
				expect.soft(resolved.sources.harness).toEqual({
					prod: { kind: "cli" },
					platform: { kind: "cli" },
					requestTimeoutMs: { kind: "default" },
					retries: { kind: "cli" },
					registryFallback: { kind: "default" },
					experimentalPolicy: { kind: "project", path: "/repo/packall.config.json" },
					experimental: { kind: "project", path: "/repo/packall.config.json" },
				});
				expect.soft(resolved.sources.plugins).toEqual({
					alpha: {
						prod: {
							kind: "user",
							path: "/home/alice/.config/packall/packall.config.json",
						},
					},
					beta: {
						file: { kind: "project", path: "/repo/packall.config.json" },
						platform: { kind: "cli" },
						locked: { kind: "default" },
					},
					gamma: {
						cacheDir: { kind: "default" },
					},
				});
				expect.soft(resolved.layers.map((layer) => [layer.kind, layer.path])).toEqual([
					["user", "/home/alice/.config/packall/packall.config.json"],
					["project", "/repo/packall.config.json"],
				]);
				expect.soft(Object.isFrozen(resolved)).toBe(true);
				expect.soft(Object.isFrozen(resolved.harness.platform)).toBe(true);
				expect.soft(forbidden).not.toHaveBeenCalled();
			}),
	);

	it.effect("prefers nearest project config and stops at .git (file or directory)", () =>
		Effect.gen(function* () {
			const host = makeHost();

			// Nearest project config in /repo/app wins over /repo/packall.config.json.
			const nearest = yield* host.resolveConfig({ cwd: "/repo/app" }).pipe(
				Effect.provide(
					memoryFs({
						files: {
							"/repo/.git": "gitdir: /worktrees/app\n",
							"/repo/packall.config.json": JSON.stringify({ retries: 5 }),
							"/repo/app/packall.config.json": JSON.stringify({ retries: 1 }),
						},
					}),
				),
			);
			expect.soft(nearest.harness.retries).toBe(1);
			expect.soft(nearest.sources.harness["retries"]).toEqual({
				kind: "project",
				path: "/repo/app/packall.config.json",
			});
			expect.soft(nearest.layers).toHaveLength(1);

			// Stops at /outer/repo/.git and never loads /outer/packall.config.json.
			const stopped = yield* host.resolveConfig({ cwd: "/outer/repo/sub" }).pipe(
				Effect.provide(
					memoryFs({
						directories: ["/outer/repo/.git"],
						files: {
							"/outer/packall.config.json": JSON.stringify({ retries: 9 }),
						},
					}),
				),
			);
			expect.soft(stopped.harness.retries).toBe(3);
			expect.soft(stopped.sources.harness["retries"]).toEqual({ kind: "default" });
			expect.soft(stopped.layers).toEqual([]);
		}),
	);

	it.effect("checks only cwd when outside a repository", () =>
		Effect.gen(function* () {
			const host = makeHost();

			// Parent config is ignored outside a repo.
			const child = yield* host.resolveConfig({ cwd: "/standalone/child" }).pipe(
				Effect.provide(
					memoryFs({
						files: {
							"/standalone/packall.config.json": JSON.stringify({ prod: true }),
						},
					}),
				),
			);
			expect.soft(child.harness.prod).toBe(false);
			expect.soft(child.layers).toEqual([]);

			// Config directly in cwd is loaded outside a repo.
			const direct = yield* host.resolveConfig({ cwd: "/standalone" }).pipe(
				Effect.provide(
					memoryFs({
						files: {
							"/standalone/packall.config.json": JSON.stringify({ prod: true }),
						},
					}),
				),
			);
			expect.soft(direct.harness.prod).toBe(true);
			expect.soft(direct.sources.harness["prod"]).toEqual({
				kind: "project",
				path: "/standalone/packall.config.json",
			});
		}),
	);

	it.effect(
		"discovers .packall/config.json for project and user config, and fails on ambiguity",
		() =>
			Effect.gen(function* () {
				const host = makeHost();

				// Project .packall/config.json at repo root and user ~/.packall/config.json.
				const resolved = yield* host
					.resolveConfig({
						cwd: "/repo/app",
						userConfigDir: "/home/alice/.config",
						homeDir: "/home/alice",
					})
					.pipe(
						Effect.provide(
							memoryFs({
								directories: ["/repo/.git"],
								files: {
									"/home/alice/.packall/config.json": JSON.stringify({
										prod: true,
										retries: 5,
									}),
									"/repo/.packall/config.json": JSON.stringify({
										retries: 1,
										plugins: { beta: { file: "../requirements.txt" } },
									}),
								},
							}),
						),
					);
				expect.soft(resolved.harness.prod).toBe(true);
				expect.soft(resolved.harness.retries).toBe(1);
				expect.soft(resolved.plugins["beta"]).toEqual({
					file: "/repo/requirements.txt",
					locked: false,
				});
				expect.soft(resolved.sources.harness["prod"]).toEqual({
					kind: "user",
					path: "/home/alice/.packall/config.json",
				});
				expect.soft(resolved.sources.harness["retries"]).toEqual({
					kind: "project",
					path: "/repo/.packall/config.json",
				});

				// Nearest directory wins across formats without ambiguity.
				const nearerDot = yield* host.resolveConfig({ cwd: "/repo/app" }).pipe(
					Effect.provide(
						memoryFs({
							directories: ["/repo/.git"],
							files: {
								"/repo/packall.config.json": JSON.stringify({ retries: 5 }),
								"/repo/app/.packall/config.json": JSON.stringify({ retries: 2 }),
							},
						}),
					),
				);
				expect.soft(nearerDot.harness.retries).toBe(2);
				expect.soft(nearerDot.sources.harness["retries"]).toEqual({
					kind: "project",
					path: "/repo/app/.packall/config.json",
				});

				// Outside a repo, cwd/.packall/config.json is found and parent/.packall/config.json is ignored.
				const standalone = yield* host.resolveConfig({ cwd: "/standalone" }).pipe(
					Effect.provide(
						memoryFs({
							files: {
								"/standalone/.packall/config.json": JSON.stringify({ prod: true }),
							},
						}),
					),
				);
				expect.soft(standalone.harness.prod).toBe(true);
				const standaloneChild = yield* host
					.resolveConfig({ cwd: "/standalone/child" })
					.pipe(
						Effect.provide(
							memoryFs({
								files: {
									"/standalone/.packall/config.json": JSON.stringify({
										prod: true,
									}),
								},
							}),
						),
					);
				expect.soft(standaloneChild.harness.prod).toBe(false);

				// Both packall.config.json and .packall/config.json in the same project dir -> ambiguous_config.
				const ambiguousProjectFs = memoryFs({
					directories: ["/repo/.git"],
					files: {
						"/repo/packall.config.json": JSON.stringify({ retries: 1 }),
						"/repo/.packall/config.json": JSON.stringify({ retries: 2 }),
					},
				});
				const ambiguousProject = yield* Effect.flip(
					host
						.resolveConfig({ cwd: "/repo/app" })
						.pipe(Effect.provide(ambiguousProjectFs)),
				);
				expect.soft(ambiguousProject.code).toBe("ambiguous_config");
				expect.soft(ambiguousProject.source).toBe("project");
				expect
					.soft(ambiguousProject.paths)
					.toEqual(["/repo/packall.config.json", "/repo/.packall/config.json"]);

				// Explicit --config and --no-config bypass discovery ambiguity.
				const explicitResolved = yield* host
					.resolveConfig({ cwd: "/repo", config: "./.packall/config.json" })
					.pipe(Effect.provide(ambiguousProjectFs));
				expect.soft(explicitResolved.harness.retries).toBe(2);
				const skippedResolved = yield* host
					.resolveConfig({ cwd: "/repo", noConfig: true })
					.pipe(Effect.provide(ambiguousProjectFs));
				expect.soft(skippedResolved.harness.retries).toBe(3);

				// Both OS user config and ~/.packall/config.json -> ambiguous_config.
				const ambiguousUser = yield* Effect.flip(
					host
						.resolveConfig({
							cwd: "/repo",
							userConfigDir: "/home/alice/.config",
							homeDir: "/home/alice",
						})
						.pipe(
							Effect.provide(
								memoryFs({
									files: {
										"/home/alice/.config/packall/packall.config.json":
											JSON.stringify({ retries: 1 }),
										"/home/alice/.packall/config.json": JSON.stringify({
											retries: 2,
										}),
									},
								}),
							),
						),
				);
				expect.soft(ambiguousUser.code).toBe("ambiguous_config");
				expect.soft(ambiguousUser.source).toBe("user");
				expect
					.soft(ambiguousUser.paths)
					.toEqual([
						"/home/alice/.config/packall/packall.config.json",
						"/home/alice/.packall/config.json",
					]);
			}),
	);

	it.effect("deduplicates when user and project config point to the same file", () =>
		Effect.gen(function* () {
			const host = makeHost();
			const reads: string[] = [];
			const resolved = yield* host
				.resolveConfig({
					cwd: "/home/alice/.config/packall",
					userConfigDir: "/home/alice/.config",
				})
				.pipe(
					Effect.provide(
						memoryFs({
							files: {
								"/home/alice/.config/packall/packall.config.json": JSON.stringify({
									retries: 1,
								}),
							},
							onRead: (filePath) => reads.push(filePath),
						}),
					),
				);
			expect.soft(reads).toEqual(["/home/alice/.config/packall/packall.config.json"]);
			expect.soft(resolved.layers).toHaveLength(1);
			expect.soft(resolved.sources.harness["retries"]).toEqual({
				kind: "user",
				path: "/home/alice/.config/packall/packall.config.json",
			});
		}),
	);

	it.effect(
		"replaces both discovered files on --config and fails if explicit file is missing",
		() =>
			Effect.gen(function* () {
				const host = makeHost();
				const readPaths: string[] = [];
				const fsLayer = memoryFs({
					directories: ["/repo/.git"],
					files: {
						"/home/alice/.config/packall/packall.config.json": JSON.stringify({
							prod: true,
						}),
						"/repo/packall.config.json": JSON.stringify({
							retries: 7,
						}),
						"/repo/ci/custom.json": JSON.stringify({
							experimentalPolicy: "deny",
							platform: ["linux"],
							plugins: { beta: { file: "./ci-reqs.txt" } },
						}),
					},
					onRead: (filePath) => readPaths.push(filePath),
				});

				const resolved = yield* host
					.resolveConfig({
						cwd: "/repo/app",
						userConfigDir: "/home/alice/.config",
						config: "../ci/custom.json",
					})
					.pipe(Effect.provide(fsLayer));

				expect.soft(readPaths).toEqual(["/repo/ci/custom.json"]);
				expect.soft(resolved.harness.prod).toBe(false);
				expect.soft(resolved.harness.retries).toBe(3);
				expect.soft(resolved.harness.experimentalPolicy).toBe("deny");
				expect.soft(resolved.plugins["beta"]).toEqual({
					file: "/repo/ci/ci-reqs.txt",
					locked: false,
				});
				expect.soft(resolved.sources.harness["experimentalPolicy"]).toEqual({
					kind: "explicit",
					path: "/repo/ci/custom.json",
				});
				expect.soft(resolved.layers.map((layer) => layer.kind)).toEqual(["explicit"]);

				const missing = yield* Effect.flip(
					host
						.resolveConfig({
							cwd: "/repo/app",
							config: "./missing.json",
						})
						.pipe(Effect.provide(fsLayer)),
				);
				expect.soft(missing).toBeInstanceOf(Host.ConfigError);
				expect.soft(missing.code).toBe("not_found");
				expect.soft(missing.source).toBe("explicit");
				expect.soft(missing.filePath).toBe("/repo/app/missing.json");
			}),
	);

	it.effect(
		"skips all filesystem discovery on --no-config and rejects combining --config with --no-config",
		() =>
			Effect.gen(function* () {
				const host = makeHost();
				const touched: string[] = [];
				const fsLayer = memoryFs({
					directories: ["/repo/.git"],
					files: {
						"/home/alice/.config/packall/packall.config.json": JSON.stringify({
							prod: true,
						}),
						"/repo/packall.config.json": JSON.stringify({ retries: 9 }),
					},
					onExists: (filePath) => touched.push(filePath),
					onRead: (filePath) => touched.push(filePath),
				});

				const skipped = yield* host
					.resolveConfig({
						cwd: "/repo/app",
						userConfigDir: "/home/alice/.config",
						noConfig: true,
						cli: { retries: 0 },
					})
					.pipe(Effect.provide(fsLayer));

				expect.soft(touched).toEqual([]);
				expect.soft(skipped.layers).toEqual([]);
				expect.soft(skipped.harness.prod).toBe(false);
				expect.soft(skipped.harness.retries).toBe(0);
				expect.soft(skipped.sources.harness["retries"]).toEqual({ kind: "cli" });

				const conflict = yield* Effect.flip(
					host
						.resolveConfig({
							cwd: "/repo/app",
							config: "./ci.json",
							noConfig: true,
						})
						.pipe(Effect.provide(fsLayer)),
				);
				expect.soft(conflict.code).toBe("conflicting_options");

				const emptyConfig = yield* Effect.flip(
					host
						.resolveConfig({ cwd: "/repo/app", config: "   " })
						.pipe(Effect.provide(fsLayer)),
				);
				expect.soft(emptyConfig.code).toBe("invalid_option");
			}),
	);
});

describe("Host.resolveConfig JSON-only loading, validation by source and secrets", () => {
	it.effect("interrupts a pending secret validator without reporting a validation error", () =>
		Effect.gen(function* () {
			const started = yield* Deferred.make<void>();
			const schema: StandardSchemaV1<string, string> = {
				"~standard": {
					version: 1,
					vendor: "test",
					validate: () => {
						Deferred.doneUnsafe(started, Effect.void);
						return new Promise<never>(() => {});
					},
				},
			};
			const host = makeHost({
				settings: {
					token: Setting.String.pipe(Setting.withSchema(schema), Setting.secret),
				},
			});
			const fiber = yield* resolveFile(host, { token: "marker" }).pipe(Effect.forkChild);
			yield* Deferred.await(started);
			yield* Fiber.interrupt(fiber);
			const exit = yield* Fiber.await(fiber);
			expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
		}),
	);

	for (const mode of ["throw", "reject", "echo"] as const) {
		it.effect(`conceals validator diagnostics and formatted causes on ${mode}`, () =>
			Effect.gen(function* () {
				const marker = "test-marker";
				const value = mode === "echo" ? `https://me:${marker}@example.invalid/` : marker;
				const schema: StandardSchemaV1<string, string> = {
					"~standard": {
						version: 1,
						vendor: "test",
						validate: (input) => {
							const error = new Error(String(input));
							if (mode === "throw") throw error;
							return Promise.reject(error);
						},
					},
				};
				const endpoint =
					mode === "echo"
						? Setting.String.pipe(Setting.withSchema(echoingSecret))
						: Setting.String.pipe(Setting.withSchema(schema), Setting.secret);
				const host = makeHost({ settings: { endpoint } });
				const filePath = "/repo/config.json";
				const exit = yield* Effect.exit(
					host.resolveConfig({ cwd: "/repo", config: filePath }).pipe(
						Effect.provide(
							memoryFs({
								files: { [filePath]: JSON.stringify({ endpoint: value }) },
							}),
						),
					),
				);
				if (Exit.isSuccess(exit)) throw new Error("Expected validation to fail");
				expect.soft(Cause.pretty(exit.cause)).not.toContain(marker);
				const error = Cause.squash(exit.cause);
				expect.soft(JSON.stringify(error)).not.toContain(marker);
				expect(error).toMatchObject({
					_tag: "ConfigError",
					code: "validation",
					source: "explicit",
					filePath,
					issues: [
						{
							source: "explicit",
							filePath,
							path: mode === "echo" ? ["endpoint", "<redacted>"] : ["endpoint"],
							message: mode === "echo" ? "<redacted>" : "Invalid value",
						},
					],
				});
			}),
		);
	}

	it.effect("redacts credential URLs in unknown keys and identifies ordinary keys", () =>
		Effect.gen(function* () {
			const marker = "test-marker";
			const key = `https://me:${marker}@example.invalid/`;
			const exit = yield* Effect.exit(
				resolveFile(makeHost(), {
					[key]: true,
					typo: true,
					plugins: { [key]: {}, other: {}, alpha: { [key]: true, missing: true } },
				}),
			);
			if (Exit.isSuccess(exit)) throw new Error("Expected validation to fail");
			const error = Cause.squash(exit.cause);
			if (!(error instanceof Host.ConfigError)) throw error;
			for (const surface of [
				JSON.stringify(error.issues),
				JSON.stringify(error),
				error.message,
				Cause.pretty(exit.cause),
			]) {
				expect.soft(surface).not.toContain(marker);
				expect.soft(surface).toContain("typo");
				expect.soft(surface).toContain("other");
				expect.soft(surface).toContain("missing");
			}
			expect(error.issues?.map(({ path }) => path)).toEqual([
				["<redacted>"],
				["typo"],
				["plugins", "<redacted>"],
				["plugins", "other"],
				["plugins", "alpha", "<redacted>"],
				["plugins", "alpha", "missing"],
			]);
		}),
	);

	it.effect("distinguishes literal dotted and empty keys from nested fields and the root", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				makeHost()
					.resolveConfig({
						cwd: "/repo",
						cli: {
							"plugins.alpha": true,
							"": true,
							plugins: { alpha: { "a.b": true, "": true } },
						},
					})
					.pipe(Effect.provide(memoryFs({ files: {} }))),
			);
			for (const path of [
				'["plugins.alpha"]',
				'[""]',
				'plugins.alpha["a.b"]',
				'plugins.alpha[""]',
			])
				expect(error.message).toContain(path + ":");
			expect(error.message).not.toContain("(root)");
		}),
	);

	it.effect("keeps the original unknown key while escaping controls in display text", () =>
		Effect.gen(function* () {
			const key = "extra\n  [cli]\u001b[31m";
			const error = yield* Effect.flip(
				makeHost()
					.resolveConfig({ cwd: "/repo", cli: { [key]: true } })
					.pipe(Effect.provide(memoryFs({ files: {} }))),
			);
			expect(error.issues?.[0]?.path).toEqual([key]);
			expect(error.message.split("\n")).toHaveLength(2);
			expect(error.message).not.toContain("\u001b");
		}),
	);

	it.effect(
		"parses JSON data only, never executes JS modules, and never echoes secret syntax snippets",
		() =>
			Effect.gen(function* () {
				const host = makeHost();
				const jsError = yield* Effect.flip(
					host.resolveConfig({ cwd: "/repo", config: "./evil.mjs" }).pipe(
						Effect.provide(
							memoryFs({
								files: {
									"/repo/evil.mjs":
										'throw new Error("executed"); export default {};',
								},
							}),
						),
					),
				);
				expect.soft(jsError.code).toBe("parse_error");
				expect.soft(jsError.source).toBe("explicit");
				expect.soft(jsError.filePath).toBe("/repo/evil.mjs");

				const secretSyntaxError = yield* Effect.flip(
					host
						.resolveConfig({
							cwd: "/repo",
							userConfigDir: "/home/alice/.config",
						})
						.pipe(
							Effect.provide(
								memoryFs({
									files: {
										"/home/alice/.config/packall/packall.config.json":
											'{"plugins":{"alpha":{"token":"top-secret-token"}}} trailing',
									},
								}),
							),
						),
				);
				expect.soft(secretSyntaxError.code).toBe("parse_error");
				expect.soft(secretSyntaxError.source).toBe("user");
				expect.soft(secretSyntaxError.message).not.toContain("top-secret-token");

				for (const root of ["null", "[]", '"text"', "42", "true"]) {
					const rootError = yield* Effect.flip(
						host.resolveConfig({ cwd: "/repo", config: "./bad.json" }).pipe(
							Effect.provide(
								memoryFs({
									files: { "/repo/bad.json": root },
								}),
							),
						),
					);
					expect.soft(rootError.code).toBe("validation");
					expect.soft(rootError.issues?.[0]?.path).toEqual([]);
				}

				const protoError = yield* Effect.flip(
					host.resolveConfig({ cwd: "/repo", config: "./proto.json" }).pipe(
						Effect.provide(
							memoryFs({
								files: {
									"/repo/proto.json": '{"__proto__":{"polluted":true}}',
								},
							}),
						),
					),
				);
				expect.soft(protoError.code).toBe("validation");
				expect.soft(protoError.issues?.[0]?.path).toEqual(["__proto__"]);
				expect.soft(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
			}),
	);

	it.effect(
		"validates every supplied layer independently by source and conceals secret diagnostics",
		() =>
			Effect.gen(function* () {
				const host = makeHost();

				// User layer has invalid python and invalid secret; project overrides both with valid values.
				// User layer MUST still fail with source = "user" and no secret leaked.
				const error = yield* Effect.flip(
					host
						.resolveConfig({
							cwd: "/repo",
							userConfigDir: "/home/alice/.config",
							cli: { retries: -2 },
						})
						.pipe(
							Effect.provide(
								memoryFs({
									directories: ["/repo/.git"],
									files: {
										"/home/alice/.config/packall/packall.config.json":
											JSON.stringify({
												plugins: {
													alpha: { token: "hunter2-secret" },
													beta: { python: "latest" },
												},
											}),
										"/repo/packall.config.json": JSON.stringify({
											plugins: {
												alpha: { token: "valid-secret" },
												beta: { python: "3.12" },
											},
										}),
									},
								}),
							),
						),
				);

				expect.soft(error.code).toBe("validation");
				expect.soft(error.message).not.toContain("hunter2-secret");
				expect.soft(error.issues).toEqual([
					{
						source: "user",
						filePath: "/home/alice/.config/packall/packall.config.json",
						path: ["plugins", "alpha", "token"],
						message: "Invalid value",
					},
					{
						source: "user",
						filePath: "/home/alice/.config/packall/packall.config.json",
						path: ["plugins", "beta", "python"],
						message: "Use a Python version such as 3.12",
					},
					{
						source: "cli",
						path: ["retries"],
						message: expect.any(String),
					},
				]);
			}),
	);

	it.effect(
		"omits secret defaults from resolved config while preserving explicitly supplied secrets",
		() =>
			Effect.gen(function* () {
				const host = makeHost();
				const fromDefaults = yield* host
					.resolveConfig({ cwd: "/repo", noConfig: true })
					.pipe(Effect.provide(memoryFs({ files: {} })));
				expect.soft(fromDefaults.plugins["alpha"]).toEqual({});
				expect.soft(JSON.stringify(fromDefaults)).not.toContain("secret-default");

				const supplied = yield* host
					.resolveConfig({
						cwd: "/repo",
						userConfigDir: "/home/alice/.config",
					})
					.pipe(
						Effect.provide(
							memoryFs({
								files: {
									"/home/alice/.config/packall/packall.config.json":
										JSON.stringify({
											plugins: { alpha: { token: "valid-secret" } },
										}),
								},
							}),
						),
					);
				expect.soft(supplied.plugins["alpha"]).toEqual({ token: "valid-secret" });
				expect.soft(supplied.sources.plugins["alpha"]?.["token"]).toEqual({
					kind: "user",
					path: "/home/alice/.config/packall/packall.config.json",
				});
			}),
	);

	it.effect(
		"stores serialized transforming inputs and async-validated strings without prematurely transforming",
		() =>
			Effect.gen(function* () {
				const host = makeHost();
				const resolved = yield* host
					.resolveConfig({ cwd: "/repo", config: "./cfg.json" })
					.pipe(
						Effect.provide(
							memoryFs({
								files: {
									"/repo/cfg.json": JSON.stringify({
										plugins: {
											beta: { sizeLimit: "025", python: "3.10" },
										},
									}),
								},
							}),
						),
					);

				expect.soft(resolved.plugins["beta"]?.["sizeLimit"]).toBe("025");
				expect.soft(resolved.plugins["beta"]?.["python"]).toBe("3.10");

				const inputs = yield* projectRunInputs({
					registration: "beta",
					settings: beta.settings,
					options: resolved.plugins,
					harness: {
						prod: resolved.harness.prod,
						platforms: allPlatforms,
						requestTimeoutMs: resolved.harness.requestTimeoutMs,
						retries: resolved.harness.retries,
						registryFallback: resolved.harness.registryFallback,
					},
				});
				expect.soft(inputs.settings.sizeLimit).toBe(25);
				expect.soft(inputs.settings.python).toBe("3.10");
			}),
	);

	it.effect("reports unreadable config files with source and path", () =>
		Effect.gen(function* () {
			const host = makeHost();
			const error = yield* Effect.flip(
				host.resolveConfig({ cwd: "/repo", config: "./locked.json" }).pipe(
					Effect.provide(
						memoryFs({
							files: { "/repo/locked.json": "{}" },
							unreadable: ["/repo/locked.json"],
						}),
					),
				),
			);
			expect.soft(error.code).toBe("read_failed");
			expect.soft(error.source).toBe("explicit");
			expect.soft(error.filePath).toBe("/repo/locked.json");
		}),
	);
});

describe("Host.resolveConfig relative paths, plugin scopes, unknown plugins, wildcards and policy", () => {
	it.effect(
		"checks only winning defaults, including hidden ones, without validating at construction",
		() =>
			Effect.gen(function* () {
				const validate = vi.fn<(typeof pythonVersion)["~standard"]["validate"]>(
					pythonVersion["~standard"].validate,
				);
				const schema: StandardSchemaV1<string, string> = {
					"~standard": { version: 1, vendor: "test", validate },
				};
				const host = makeHost({
					settings: { count: Setting.NonNegativeInt.pipe(Setting.withDefault(-3)) },
					plugins: [
						[
							"alpha",
							custom({
								python: Setting.String.pipe(
									Setting.withDefault("hidden-marker"),
									Setting.withSchema(schema),
									Setting.secret,
								),
							}),
						],
					],
				});
				expect(validate).not.toHaveBeenCalled();
				const run = (cli?: Host.ConfigOverrides) =>
					host
						.resolveConfig({ cwd: "/repo", noConfig: true, cli })
						.pipe(Effect.provide(memoryFs({ files: {} })));
				const valid = yield* run({ count: 0, plugins: { alpha: { python: "3.11" } } });
				expect(valid.harness["count"]).toBe(0);
				expect(validate).toHaveBeenCalledOnce();
				const error = yield* Effect.flip(run());
				expect(error.source).toBe("default");
				expect(error.issues).toMatchObject([
					{ source: "default", path: ["count"] },
					{
						source: "default",
						path: ["plugins", "alpha", "python"],
						message: "Invalid value",
					},
				]);
				expect(error.message).not.toContain("hidden-marker");
			}),
	);

	it.effect("leaves blank paths to the field validator and preserves spaces in filenames", () =>
		Effect.gen(function* () {
			const host = makeHost({
				settings: {
					file: Setting.String.pipe(Setting.path),
					files: Setting.Array(Setting.String).pipe(Setting.path),
				},
			});
			const resolved = yield* resolveFile(host, { file: "", files: ["  ", " file "] });
			expect(resolved.harness).toMatchObject({ file: "", files: ["  ", "/repo/sub/ file "] });

			const required = Setting.String.pipe(
				Setting.withSchema(Schema.String.check(Schema.isPattern(/\S/))),
			);
			const strict = makeHost({
				settings: {
					file: required.pipe(Setting.path),
					files: Setting.Array(required).pipe(Setting.path),
				},
			});
			const error = yield* Effect.flip(
				resolveFile(strict, { file: "  ", files: ["ok", ""] }),
			);
			expect(error.issues).toMatchObject([
				{ source: "explicit", path: ["file"] },
				{ source: "explicit", path: ["files", 1] },
			]);
		}),
	);

	it.effect("validates absolute scalar and list paths before projection for every source", () =>
		Effect.gen(function* () {
			const absolute = Setting.String.pipe(
				Setting.withSchema(Schema.String.check(Schema.isPattern(/^\//))),
			);
			const plugin = custom({
				file: absolute.pipe(Setting.path, Setting.withDefault("./default")),
				files: Setting.Array(absolute).pipe(Setting.path),
				key: absolute.pipe(Setting.path, Setting.secret),
			});
			const host = makeHost({ plugins: [["alpha", plugin]] });
			const config = { plugins: { alpha: { files: ["./list"], key: "./key" } } };
			expect(Schema.decodeUnknownSync(host.configInputSchema)(config)).toEqual(config);
			const resolved = yield* host
				.resolveConfig({
					cwd: "/repo",
					userConfigDir: "/user",
					cli: { plugins: { alpha: { key: "./cli" } } },
				})
				.pipe(
					Effect.provide(
						memoryFs({
							files: {
								"/user/packall/packall.config.json": JSON.stringify(config),
								"/repo/.packall/config.json": JSON.stringify({
									plugins: { alpha: { key: "./project" } },
								}),
							},
						}),
					),
				);
			expect(resolved.layers[1]?.plugins["alpha"]?.["key"]).toBe("/repo/.packall/project");
			const inputs = yield* projectRunInputs({
				registration: "alpha",
				settings: plugin.settings,
				options: resolved.plugins,
				harness: { ...resolved.harness, platforms: allPlatforms },
			});
			expect(inputs.settings).toEqual({
				file: "/repo/default",
				files: ["/user/packall/list"],
				key: "/repo/cli",
			});
			const relative = Setting.String.pipe(
				Setting.withSchema(Schema.String.check(Schema.isPattern(/^\.\//))),
			);
			const failing = makeHost({
				settings: {
					file: relative.pipe(Setting.path),
					files: Setting.Array(relative).pipe(Setting.path),
				},
			});
			const error = yield* Effect.flip(
				resolveFile(failing, { file: "./value", files: ["./value"] }),
			);
			expect(error.filePath).toBe("/repo/sub/cfg.json");
			expect(error.issues).toMatchObject([
				{ source: "explicit", path: ["file"] },
				{ source: "explicit", path: ["files", 0] },
			]);
		}),
	);

	it("rejects secret path defaults in either modifier order without exposing the fallback", () => {
		for (const key of [
			Setting.String.pipe(Setting.path, Setting.withDefault("./marker"), Setting.secret),
			Setting.String.pipe(Setting.secret, Setting.withDefault("./marker"), Setting.path),
			Setting.Array(Setting.String).pipe(
				Setting.secret,
				Setting.path,
				Setting.withDefault(["./marker"]),
			),
			Setting.Array(Setting.String).pipe(
				Setting.withDefault(["./marker"]),
				Setting.path,
				Setting.secret,
			),
		]) {
			const preset = { key };
			expect(() => custom({ ...preset })).toThrow(
				/^Secret path setting "key" cannot have a default$/,
			);
			expect(() => makeHost({ settings: { ...preset } })).toThrow(
				/^Secret path setting "key" cannot have a default$/,
			);
		}
	});

	it.effect("round trips scalar and list paths across Windows shares, hosts and drives", () =>
		Effect.gen(function* () {
			const host = makeHost();
			const path = yield* Path.Path;
			const network = "//fileserver/engineering/work/@scope/project/.npmrc";
			const other = "//other/engineering/project/.npmrc";
			const local = "C:/work/@scope/project/.npmrc";
			const sameShare = "//fileserver/team/work/.npmrc";
			const extraFiles = [network, sameShare, other, local];
			for (const [base, list] of [
				["//fileserver/team/test", [network, "../work/.npmrc", other, local]],
				["C:/work/test", [network, sameShare, other, "../@scope/project/.npmrc"]],
			] as const) {
				const directory = path.resolve(base);
				const config = path.join(directory, "copy.json");
				for (const [index, file] of extraFiles.entries()) {
					const original = yield* host.resolveConfig({
						cwd: directory,
						noConfig: true,
						cli: { plugins: { beta: { file, extraFiles } } },
					});
					const document = configOutput(original, { host }, { directory, path });
					expect.soft(document).toMatchObject({
						plugins: { beta: { file: list[index], extraFiles: list } },
					});
					const fresh = yield* host
						.resolveConfig({ cwd: directory, config })
						.pipe(
							Effect.provide(
								Layer.merge(
									memoryFs({ files: { [config]: JSON.stringify(document) } }),
									NodePath.layerWin32,
								),
							),
						);
					expect.soft(fresh.plugins["beta"]).toEqual(original.plugins["beta"]);
				}
			}
		}).pipe(Effect.provide(Layer.merge(FileSystem.layerNoop({}), NodePath.layerWin32))),
	);

	it.effect(
		"resolves relative paths from each declaring file and CLI/default paths from cwd",
		() =>
			Effect.gen(function* () {
				const host = makeHost({
					settings: {
						outDir: Setting.String.pipe(Setting.path, Setting.withDefault("./dist")),
						specFiles: Setting.Array(Setting.String).pipe(Setting.path),
					},
				});

				const fromFiles = yield* host
					.resolveConfig({
						cwd: "/repo/apps/web",
						userConfigDir: "/home/alice/.config",
					})
					.pipe(
						Effect.provide(
							memoryFs({
								directories: ["/repo/.git"],
								files: {
									"/home/alice/.config/packall/packall.config.json":
										JSON.stringify({
											specFiles: ["./user-specs.txt"],
											plugins: {
												beta: {
													file: "./user-reqs.txt",
													extraFiles: ["./a.txt", "/abs/b.txt"],
												},
											},
										}),
									"/repo/packall.config.json": JSON.stringify({
										outDir: "./bundles",
										plugins: {
											beta: {
												file: "./reqs/project.txt",
											},
										},
									}),
								},
							}),
						),
					);

				expect.soft(fromFiles.harness["outDir"]).toBe("/repo/bundles");
				expect
					.soft(fromFiles.harness["specFiles"])
					.toEqual(["/home/alice/.config/packall/user-specs.txt"]);
				expect.soft(fromFiles.plugins["beta"]).toEqual({
					file: "/repo/reqs/project.txt",
					extraFiles: ["/home/alice/.config/packall/a.txt", "/abs/b.txt"],
					locked: false,
				});
				expect.soft(fromFiles.plugins["gamma"]).toEqual({
					cacheDir: "/repo/apps/web/.cache",
				});

				// CLI path overrides resolve from cwd, and [] clears an inherited path list.
				const withCli = yield* host
					.resolveConfig({
						cwd: "/repo/apps/web",
						userConfigDir: "/home/alice/.config",
						cli: {
							outDir: "../out",
							plugins: {
								beta: {
									file: "./local.txt",
									extraFiles: [],
								},
							},
						},
					})
					.pipe(
						Effect.provide(
							memoryFs({
								directories: ["/repo/.git"],
								files: {
									"/home/alice/.config/packall/packall.config.json":
										JSON.stringify({
											plugins: { beta: { extraFiles: ["./a.txt"] } },
										}),
								},
							}),
						),
					);

				expect.soft(withCli.harness["outDir"]).toBe("/repo/apps/out");
				expect.soft(withCli.plugins["beta"]).toEqual({
					file: "/repo/apps/web/local.txt",
					extraFiles: [],
					locked: false,
				});
			}),
	);

	it.effect("treats undefined CLI entries as omitted and keeps plugin scopes distinct", () =>
		Effect.gen(function* () {
			const host = makeHost();
			const resolved = yield* host
				.resolveConfig({
					cwd: "/repo",
					cli: {
						prod: undefined,
						retries: 0,
						platform: [],
						plugins: {
							alpha: undefined,
							beta: { locked: undefined, platform: ["linux"] },
							gamma: { platform: ["darwin"] },
						},
					},
				})
				.pipe(
					Effect.provide(
						memoryFs({
							directories: ["/repo/.git"],
							files: {
								"/repo/packall.config.json": JSON.stringify({
									prod: true,
									platform: ["win32"],
									plugins: {
										alpha: { prod: true },
										beta: { locked: true, platform: ["win32"] },
									},
								}),
							},
						}),
					),
				);

			expect.soft(resolved.harness.prod).toBe(true);
			expect.soft(resolved.harness.retries).toBe(0);
			expect.soft(resolved.harness.platform).toEqual([]);
			expect.soft(resolved.plugins["alpha"]).toEqual({ prod: true });
			expect.soft(resolved.plugins["beta"]).toEqual({ locked: true, platform: ["linux"] });
			expect.soft(resolved.plugins["gamma"]).toEqual({
				cacheDir: "/repo/.cache",
				platform: ["darwin"],
			});
		}),
	);

	it.effect(
		"rejects unknown plugins, aliases in plugins map, and stale settings after override",
		() =>
			Effect.gen(function* () {
				const overridden = makeHost({
					overrides: [["beta", gamma]],
				});
				const error = yield* Effect.flip(
					overridden
						.resolveConfig({
							cwd: "/repo",
							config: "./team.json",
						})
						.pipe(
							Effect.provide(
								memoryFs({
									files: {
										"/repo/team.json": JSON.stringify({
											plugins: {
												cargo: { locked: true },
												be: { platform: ["linux"] },
												// `beta` was overridden by `gamma`, so `python` is no longer valid on `beta`.
												beta: { python: "3.12" },
											},
										}),
									},
								}),
							),
						),
				);

				expect.soft(error.code).toBe("validation");
				expect.soft(error.issues).toEqual([
					{
						source: "explicit",
						filePath: "/repo/team.json",
						path: ["plugins", "cargo"],
						message: 'Unknown plugin "cargo"',
					},
					{
						source: "explicit",
						filePath: "/repo/team.json",
						path: ["plugins", "be"],
						message: 'Unknown plugin "be" (use "beta")',
					},
					{
						source: "explicit",
						filePath: "/repo/team.json",
						path: ["plugins", "beta", "python"],
						message: "Unknown setting",
					},
				]);
				expect.soft(forbidden).not.toHaveBeenCalled();
			}),
	);

	it.effect(
		"keeps experimentalPolicy and wildcard experimental approvals independent and literal",
		() =>
			Effect.gen(function* () {
				const host = makeHost(); // Host default experimentalPolicy is "warn".
				const teamFs = memoryFs({
					directories: ["/repo/.git"],
					files: {
						"/repo/packall.config.json": JSON.stringify({
							experimentalPolicy: "deny",
							experimental: ["beta", "alpha:*"],
						}),
					},
				});

				// 1. Team config with deny + ["beta", "alpha:*"]: preserves exact selectors literally.
				const team = yield* host
					.resolveConfig({ cwd: "/repo" })
					.pipe(Effect.provide(teamFs));
				expect.soft(team.harness.experimentalPolicy).toBe("deny");
				expect.soft(team.harness.experimental).toEqual(["beta", "alpha:*"]);

				const teamInspect = host.inspect({
					specs: ["alpha:pkg", "beta:pkg"],
					options: { alpha: { native: true }, beta: { preview: true } },
					experimentalPolicy: team.harness.experimentalPolicy,
					experimental: team.harness.experimental,
				});
				expect.soft(teamInspect.blocked).toBe(true);
				expect.soft(teamInspect.approved).toEqual(["beta", "alpha:native"]);
				expect.soft(teamInspect.diagnostics).toEqual([
					{
						severity: "error",
						code: "experimental_not_enabled",
						feature: "beta:preview",
					},
				]);

				// 2. Overriding experimentalPolicy to "warn" via CLI keeps project's approvals untouched.
				const warned = yield* host
					.resolveConfig({
						cwd: "/repo",
						cli: { experimentalPolicy: "warn" },
					})
					.pipe(Effect.provide(teamFs));
				expect.soft(warned.harness.experimentalPolicy).toBe("warn");
				expect.soft(warned.harness.experimental).toEqual(["beta", "alpha:*"]);
				expect.soft(warned.sources.harness["experimentalPolicy"]).toEqual({ kind: "cli" });
				expect.soft(warned.sources.harness["experimental"]).toEqual({
					kind: "project",
					path: "/repo/packall.config.json",
				});

				const warnedInspect = host.inspect({
					specs: ["alpha:pkg", "beta:pkg"],
					options: { alpha: { native: true }, beta: { preview: true } },
					experimentalPolicy: warned.harness.experimentalPolicy,
					experimental: warned.harness.experimental,
				});
				expect.soft(warnedInspect.blocked).toBe(false);
				expect.soft(warnedInspect.approved).toEqual(["beta", "alpha:native"]);
				expect.soft(warnedInspect.diagnostics).toEqual([
					{
						severity: "warning",
						code: "experimental_use",
						feature: "beta:preview",
					},
				]);

				// 3. Overriding experimental with ["beta:*"] replaces the list while keeping policy "deny".
				const scopedWildcard = yield* host
					.resolveConfig({
						cwd: "/repo",
						cli: { experimental: ["beta:*"] },
					})
					.pipe(Effect.provide(teamFs));
				expect.soft(scopedWildcard.harness.experimentalPolicy).toBe("deny");
				expect.soft(scopedWildcard.harness.experimental).toEqual(["beta:*"]);
				expect.soft(scopedWildcard.sources.harness["experimentalPolicy"]).toEqual({
					kind: "project",
					path: "/repo/packall.config.json",
				});
				expect
					.soft(scopedWildcard.sources.harness["experimental"])
					.toEqual({ kind: "cli" });

				const betaOnlyInspect = host.inspect({
					specs: ["beta:pkg"],
					options: { beta: { preview: true } },
					experimentalPolicy: scopedWildcard.harness.experimentalPolicy,
					experimental: scopedWildcard.harness.experimental,
				});
				expect.soft(betaOnlyInspect.blocked).toBe(false);
				expect.soft(betaOnlyInspect.approved).toEqual(["beta", "beta:preview"]);

				// 4. Blanket wildcard ["*"] is preserved literally and approves all gates under deny.
				const blanket = yield* host
					.resolveConfig({
						cwd: "/repo",
						cli: { experimental: ["*"] },
					})
					.pipe(Effect.provide(teamFs));
				expect.soft(blanket.harness.experimental).toEqual(["*"]);
				expect
					.soft(
						host.inspect({
							specs: ["alpha:pkg", "beta:pkg"],
							options: { alpha: { native: true }, beta: { preview: true } },
							experimentalPolicy: blanket.harness.experimentalPolicy,
							experimental: blanket.harness.experimental,
						}).blocked,
					)
					.toBe(false);

				// 5. Empty list [] clears project approvals while keeping policy "deny".
				const cleared = yield* host
					.resolveConfig({
						cwd: "/repo",
						cli: { experimental: [] },
					})
					.pipe(Effect.provide(teamFs));
				expect.soft(cleared.harness.experimentalPolicy).toBe("deny");
				expect.soft(cleared.harness.experimental).toEqual([]);
				expect
					.soft(
						host.inspect({
							specs: ["beta:pkg"],
							experimentalPolicy: cleared.harness.experimentalPolicy,
							experimental: cleared.harness.experimental,
						}).blocked,
					)
					.toBe(true);
			}),
	);
});

describe("userConfigDir (Node)", () => {
	it("resolves OS user configuration directories across Windows, macOS and Linux", () => {
		expect
			.soft(
				userConfigDir({
					platform: "win32",
					env: { APPDATA: "C:\\Users\\alice\\AppData\\Roaming" },
					homeDir: "C:\\Users\\alice",
				}),
			)
			.toBe("C:\\Users\\alice\\AppData\\Roaming");
		expect
			.soft(
				userConfigDir({
					platform: "win32",
					env: {},
					homeDir: "C:\\Users\\alice",
				}),
			)
			.toBe("C:\\Users\\alice\\AppData\\Roaming");
		expect
			.soft(
				userConfigDir({
					platform: "darwin",
					env: {},
					homeDir: "/Users/alice",
				}),
			)
			.toBe("/Users/alice/Library/Application Support");
		expect
			.soft(
				userConfigDir({
					platform: "darwin",
					env: { XDG_CONFIG_HOME: "/Users/alice/.xdg" },
					homeDir: "/Users/alice",
				}),
			)
			.toBe("/Users/alice/.xdg");
		expect
			.soft(
				userConfigDir({
					platform: "linux",
					env: { XDG_CONFIG_HOME: "/home/alice/.custom-config" },
					homeDir: "/home/alice",
				}),
			)
			.toBe("/home/alice/.custom-config");
		expect
			.soft(
				userConfigDir({
					platform: "linux",
					env: { XDG_CONFIG_HOME: "relative/ignored" },
					homeDir: "/home/alice",
				}),
			)
			.toBe("/home/alice/.config");
		expect
			.soft(
				userConfigDir({
					platform: "linux",
					env: {},
					homeDir: "",
				}),
			)
			.toBeUndefined();
		expect
			.soft(
				userConfigLocations({
					platform: "linux",
					env: { XDG_CONFIG_HOME: "/home/alice/.custom-config" },
					homeDir: "/home/alice",
				}),
			)
			.toEqual({
				userConfigDir: "/home/alice/.custom-config",
				homeDir: "/home/alice",
			});
	});
});
