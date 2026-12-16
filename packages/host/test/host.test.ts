import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { describe, expect, expectTypeOf, it, vi } from "vitest";

import type { Inventory, Registry } from "@packall/core";
import { Host } from "@packall/host";
import { Plugin, Setting } from "@packall/plugin";

class Index extends Context.Service<Index, Registry.Service>()("test/Index") {}
class Cache extends Context.Service<Cache, Inventory>()("test/Cache") {}

const rules = vi.fn<() => never>(() => {
	throw new Error("rules called");
});
const registry = vi.fn<() => Effect.Effect<Registry.Service, never, Index>>(() =>
	Effect.service(Index),
);
const prepareBundle = vi.fn<() => Effect.Effect<Inventory, never, Cache>>(() =>
	Effect.service(Cache),
);

const pypi = Plugin.make({
	id: "pypi",
	version: "1",
	description: "Python index",
	settings: { python: Setting.Array(Setting.String), prod: Setting.Boolean },
	rules,
	registry,
});
const uv = Plugin.make({
	id: "uv",
	version: "2",
	description: "Python manager",
	settings: { cache: Setting.String, prod: Setting.Boolean },
	prepareBundle,
});
const base = {
	toolVersion: "1.2.3",
	default: "pypi",
	plugins: [["pypi", pypi, { aliases: ["py"], experimental: true }]],
} satisfies Host.Config;

describe("Host.make", () => {
	it("replaces only the implementation under the canonical name", () => {
		const host = Host.make({
			toolVersion: "1",
			default: "pypi",
			experimentalPolicy: "deny",
			plugins: [["pypi", pypi, { aliases: ["py"], experimental: true }]],
			overrides: [["pypi", uv]],
		});
		expectTypeOf<Host.Requirements<typeof host>>().toEqualTypeOf<Cache>();
		expectTypeOf(host.default).toEqualTypeOf<"pypi">();
		const [entry] = host.registrations;
		expectTypeOf(entry.name).toEqualTypeOf<"pypi">();
		expectTypeOf(entry.plugin.settings).toEqualTypeOf<typeof uv.settings>();
		expect(entry).toEqual({ name: "pypi", aliases: ["py"], experimental: true, plugin: uv });
		expect(entry.plugin.metadata.id).toBe("uv");
		expect(host.experimentalPolicy).toBe("deny");
		expect(host.default).toBe("pypi");
		expect(Host.make(base).registrations[0]?.plugin).toBe(pypi);
	});

	it("registers uv independently and preserves distinct service and setting types", () => {
		const host = Host.make({
			toolVersion: "1",
			default: "pypi",
			plugins: [
				["pypi", pypi, { experimental: true }],
				["uv", uv],
			],
		});
		expectTypeOf<Host.Requirements<typeof host>>().toEqualTypeOf<Cache | Index>();
		const [first, second] = host.registrations;
		expectTypeOf(first.plugin.settings).toEqualTypeOf<typeof pypi.settings>();
		expectTypeOf(second.plugin.settings).toEqualTypeOf<typeof uv.settings>();
		expect(first.plugin).toBe(pypi);
		expect(second.plugin).toBe(uv);
		expect(second.experimental).toBe(false);
		expect(host.experimentalPolicy).toBe("warn");
		expect(rules).not.toHaveBeenCalled();
		expect(registry).not.toHaveBeenCalled();
		expect(prepareBundle).not.toHaveBeenCalled();
	});

	it("keeps both service requirements when an override is optional", () => {
		const optional = (overrides?: readonly [readonly ["pypi", typeof uv]]) =>
			Host.make({ toolVersion: "1", default: "pypi", plugins: [["pypi", pypi]], overrides });
		expectTypeOf<Host.Requirements<ReturnType<typeof optional>>>().toEqualTypeOf<
			Index | Cache
		>();
		expect(optional().registrations[0].plugin).toBe(pypi);
		expect(optional([["pypi", uv]]).registrations[0].plugin).toBe(uv);
	});

	it("keeps the engine on the entry a dynamic override did not target", () => {
		const replace = (target: `py-${string}`) =>
			Host.make({
				toolVersion: "1",
				default: "py-a",
				plugins: [
					["py-a", pypi],
					["py-b", pypi],
				],
				overrides: [[target, uv]],
			});
		const host = replace("py-b");
		expectTypeOf<Host.Requirements<typeof host>>().toEqualTypeOf<Index | Cache>();
		const [first, second] = host.registrations;
		expectTypeOf(first.plugin).toEqualTypeOf<typeof pypi | typeof uv>();
		expectTypeOf(second.plugin).toEqualTypeOf<typeof pypi | typeof uv>();
		expect(first.plugin).toBe(pypi);
		expect(second.plugin).toBe(uv);
		expect(replace("py-a").registrations[0].plugin).toBe(uv);
	});

	it("does not assume two names with the same template type are equal", () => {
		const configure = (name: `py-${number}`, target: `py-${number}`) =>
			Host.make({
				toolVersion: "1",
				default: name,
				plugins: [
					[name, pypi],
					["py-2", pypi],
				],
				overrides: [[target, uv]],
			});
		const host = configure("py-1", "py-2");
		expectTypeOf<Host.Requirements<typeof host>>().toEqualTypeOf<Index | Cache>();
		expectTypeOf(host.registrations[0].plugin).toEqualTypeOf<typeof pypi | typeof uv>();
		expect(host.registrations[0].plugin).toBe(pypi);
	});

	it("accepts custom names and snapshots aliases", () => {
		const aliases = ["py"];
		const host = Host.make({
			toolVersion: "1",
			default: "python-3",
			plugins: [["python-3", uv, { aliases }]],
		});
		aliases.push("other");
		expect(host.registrations[0].aliases).toEqual(["py"]);
		expect(Object.isFrozen(host.registrations[0])).toBe(true);
		expect(Object.isFrozen(host.registrations)).toBe(true);
	});

	it.each([
		[{ default: "py" }, /Unknown default.*py/],
		[{ default: "unknown" }, /Unknown default.*unknown/],
		[
			{
				plugins: [
					["pypi", pypi],
					["pypi", uv],
				],
			},
			/Duplicate.*pypi/,
		],
		[{ plugins: [["pypi", pypi, { aliases: ["py", "py"] }]] }, /Duplicate.*py/],
		[{ plugins: [...base.plugins, ["py", uv]] }, /Duplicate.*py/],
		[{ plugins: [...base.plugins, ["uv", uv, { aliases: ["py"] }]] }, /Duplicate.*py/],
		[{ plugins: [...base.plugins, ["uv", uv, { aliases: ["pypi"] }]] }, /Duplicate.*pypi/],
		[{ overrides: [["py", uv]] }, /unknown registration "py"/],
		[{ overrides: [["other", uv]] }, /unknown registration "other"/],
		[
			{
				overrides: [
					["pypi", uv],
					["pypi", uv],
				],
			},
			/Duplicate override.*pypi/,
		],
		[{ plugins: [["pypi", uv, { aliases: ["uv:*"] }]] }, /Invalid.*alias/],
		[{ plugins: [["ab:cd", uv]] }, /Invalid registration/],
		[
			{
				plugins: [
					["pypi", pypi],
					["unused", { ...uv, rules }],
				],
			},
			/Plugin.make.*unused/,
		],
		[{ overrides: [["pypi", { ...uv, prepareBundle: 1 }]] }, /Plugin.make.*pypi/],
		[{ overrides: [["pypi", uv, { experimental: false }]] }, /Expected an override/],
		[{ overrides: null }, /list of overrides/],
		[
			{
				plugins: [["pypi", pypi, new Map([["experimental", true]])]],
				overrides: [["pypi", uv]],
				experimentalPolicy: "deny",
			},
			/Invalid registration options for "pypi"/,
		],
		[{ plugins: [["pypi", uv, { experimental: "no" }]] }, /boolean/],
		[{ plugins: [["pypi", uv, { aliases: "py" }]] }, /list of aliases/],
		[{ plugins: [null] }, /Expected \[name/],
		[{ experimentalPolicy: "off" }, /experimentalPolicy/],
		[{ override: [["pypi", uv]] }, /Unknown host option "override"/],
		[{ toolName: "  " }, /tool name/],
		[{ toolName: null }, /tool name/],
		[{ toolVersion: "" }, /tool version/],
	] satisfies Array<[unknown, RegExp]>)(
		"rejects invalid host input %# before any hook",
		(change, error) => {
			expect(() => Reflect.apply(Host.make, undefined, [{ ...base, ...change }])).toThrow(
				error,
			);
			expect(rules).not.toHaveBeenCalled();
			expect(registry).not.toHaveBeenCalled();
			expect(prepareBundle).not.toHaveBeenCalled();
		},
	);
});
