import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import type { Inventory } from "@packall/core";
import type { HarnessOptions } from "@packall/plugin";
import { Plugin, Setting, Transport } from "@packall/plugin";

const details = { id: "my-manager", version: "2.1.0", description: "Offline cache" };
const unused = (): never => {
	throw new Error("hook called");
};
const manager = { ...details, prepareBundle: unused };
const engine = { ...details, rules: unused, registry: unused };

const cache = (registration: string, id: number, spec: string): Inventory => ({
	registration,
	requests: [{ id, spec, targets: [] }],
	packages: [],
	groups: [
		{
			id: "cache",
			prefixable: true,
			requestIds: [id],
			files: [{ payloadId: "lock", relativePath: "project/uv.lock" }],
		},
	],
	payloads: [
		{
			id: "lock",
			filename: "uv.lock",
			source: { path: "uv.lock" },
			hashes: [],
			placement: { _tag: "Fixed", groupId: "cache" },
		},
	],
	supportsManifestV2: false,
});

describe("Plugin.make", () => {
	it("infers decoded settings separately from shared inputs and services", () => {
		const plugin = Plugin.make({
			...details,
			settings: {
				limit: Setting.String.pipe(
					Setting.withSchema(Schema.NumberFromString),
					Setting.withDefault("3"),
				),
				prod: Setting.Boolean,
			},
			rules: ({ settings, harness }) => {
				expectTypeOf(settings).toEqualTypeOf<{
					readonly limit: number;
					readonly prod?: boolean;
				}>();
				expectTypeOf(harness).toEqualTypeOf<HarnessOptions>();
				// @ts-expect-error a sibling's setting is unavailable
				void settings.python;
				// @ts-expect-error harness options are read-only
				harness.prod = true;
				return unused();
			},
			registry: ({ settings }) =>
				Effect.gen(function* () {
					expectTypeOf(settings.limit).toEqualTypeOf<number>();
					yield* Transport;
					return unused();
				}),
		});
		expectTypeOf<Plugin.Requirements<typeof plugin>>().toEqualTypeOf<Transport>();
		expect(Plugin.isPlugin(plugin)).toBe(true);
	});

	it("types an Effect, a callback and an async generator against the same inventory", () => {
		const plugin = Plugin.make({
			...details,
			settings: { cache: Setting.String },
			prepareBundle: ({ registration, requests, harness, settings, signal }) =>
				Effect.gen(function* () {
					expectTypeOf(signal).toEqualTypeOf<AbortSignal>();
					expectTypeOf(settings.cache).toEqualTypeOf<string | undefined>();
					expectTypeOf(harness.prod).toEqualTypeOf<boolean>();
					yield* Transport;
					const [request] = requests;
					if (!request) return yield* Effect.fail(new Error("Expected one request"));
					return cache(registration, request.id, request.spec);
				}),
		});
		const callback = Plugin.make({
			...details,
			async prepareBundle({ registration, emit }) {
				emit({ kind: "progress", message: "Reading cache" });
				return cache(registration, 0, "demo");
			},
		});
		const generator = Plugin.make({
			...details,
			async *prepareBundle({ registration }) {
				yield { kind: "warning", message: "Using cache" };
				return cache(registration, 0, "demo");
			},
		});
		expectTypeOf<Plugin.Requirements<typeof plugin>>().toEqualTypeOf<Transport>();
		expectTypeOf<Plugin.Requirements<typeof callback | typeof generator>>().toBeNever();
	});

	it("keeps only static discovery data and snapshots the fields without validating values", () => {
		const validate = vi.fn<typeof unused>(unused);
		const settings = {
			prod: Setting.Boolean.pipe(Setting.withDefault(false)),
			token: Setting.String.pipe(
				Setting.withDefault("private-token"),
				Setting.secret,
				Setting.withSchema({ "~standard": { vendor: "fixture", version: 1, validate } }),
			),
		};
		const examples = ["demo"];
		const metadata = {
			...details,
			documentation: "https://example.org/cache",
			examples,
			capabilities: ["plan"],
			harness: ["prod"] as const,
			experimental: [{ id: "preview", settings: ["prod"], capabilities: ["plan"] }],
		};
		const plugin = Plugin.make({ ...manager, ...metadata, settings });
		examples.push("changed");
		expect(plugin.metadata).toEqual({
			...metadata,
			kind: "manager",
			examples: ["demo"],
			options: [
				{
					name: "prod",
					option: "prod",
					hint: { type: "boolean" },
					default: false,
					secret: false,
				},
				{ name: "token", option: "token", hint: { type: "string" }, secret: true },
			],
		});
		expect(plugin.settings).not.toBe(settings);
		expect(JSON.stringify(plugin.metadata)).not.toContain("private-token");
		expect(JSON.stringify(plugin)).not.toContain("private-token");
		expect(validate).not.toHaveBeenCalled();
	});

	it("refuses settings that would disappear from the decoded inputs", () => {
		const key = Symbol("limit");
		const limit = Setting.String.pipe(Setting.withDefault("3"));
		const hidden = Object.defineProperty({ limit }, "limit", { enumerable: false });
		expect(() => Plugin.make({ ...manager, settings: { [key]: limit } })).toThrow(
			/enumerable string/,
		);
		expect(() => Plugin.make({ ...manager, settings: hidden })).toThrow(/enumerable string/);
	});

	it.each(["demo", ":dummy", "demo:dummy"])(
		"keeps URL credentials out of metadata %#",
		(credentials) => {
			const documentation = `https://${credentials}@example.org/help`;
			expect(() => Plugin.make({ ...manager, documentation })).toThrow(
				/^Expected an HTTP or HTTPS documentation URL without credentials for "my-manager"$/,
			);
		},
	);

	it("rejects a mixed definition even through a variable", () => {
		const both = { ...engine, ...manager };
		// @ts-expect-error the engine cannot supply a manager hook
		expect(() => Plugin.make(both)).toThrow(/rules and registry or prepareBundle/);
		// @ts-expect-error the registry is required
		expect(() => Plugin.make({ ...details, rules: unused })).toThrow(/registry/);
		// @ts-expect-error no implementation
		expect(() => Plugin.make(details)).toThrow(/prepareBundle/);
		expectTypeOf(() =>
			// @ts-expect-error managers must return an inventory
			Plugin.make({ ...details, prepareBundle: async () => "done" }),
		).toBeFunction();
	});

	it.each([
		[null, /definition/],
		[{ ...engine, registry: "missing" }, /registry/],
		[{ ...manager, registry: false }, /registry/],
		[{ ...manager, rules: null }, /rules/],
		[{ ...manager, prepareBundle: 1 }, /prepareBundle/],
		[{ ...manager, id: "Bad Name" }, /implementation ID/],
		[{ ...manager, id: "*" }, /implementation ID/],
		[{ ...manager, version: " " }, /version/],
		[{ ...manager, description: false }, /description/],
		[{ ...manager, documentation: "javascript:alert()" }, /documentation/],
		[{ ...manager, examples: "demo" }, /examples/],
		[{ ...manager, capabilities: ["plan", "plan"] }, /Duplicate/],
		[{ ...manager, harness: ["sibling"] }, /harness/],
		[{ ...manager, experimental: [{ id: "bad", settings: ["other"] }] }, /Unknown setting/],
		[
			{ ...manager, experimental: [{ id: "bad", capabilities: ["other"] }] },
			/Unknown capability/,
		],
		[{ ...manager, settings: [] }, /record of settings/],
		[{ ...manager, settings: new Map() }, /record of settings/],
		[{ ...manager, settings: { broken: {} } }, /Invalid setting/],
		[
			{ ...manager, settings: { broken: { ...Setting.String, schema: {} } } },
			/Invalid setting/,
		],
		[{ ...manager, settings: { broken: { ...Setting.String, secret: 1 } } }, /Invalid setting/],
		[{ ...manager, settings: { spec: Setting.String } }, /reserves/],
		[
			{ ...manager, settings: { limit: Setting.Int.pipe(Setting.withDefault(Infinity)) } },
			/default/,
		],
		[
			{ ...manager, settings: { retryCount: Setting.Int, "retry-count": Setting.Int } },
			/retryCount.*retry-count/,
		],
	] satisfies Array<[unknown, RegExp]>)(
		"refuses malformed JavaScript definition %#",
		(definition, error) => {
			expect(() => Reflect.apply(Plugin.make, undefined, [definition])).toThrow(error);
		},
	);
});
