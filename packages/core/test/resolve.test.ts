import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import { makeEcosystems, parseSpec as parseRouted } from "../src/ecosystem/ecosystems.js";
import {
	FilesMissingError,
	FilesRefusedError,
	PackageNotFoundError,
	RegistryUnreachableError,
	VersionConflictError,
} from "../src/errors.js";
import { defaultResolveOptions } from "../src/options.js";
import type { ResolveOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import type { Registries } from "../src/registry.js";
import type { ResolvedPackage } from "../src/resolve.js";
import { keyOf, recordResolved, resolve } from "../src/resolve.js";
import { defined } from "./defined.js";
import { FakeEcosystem, fakeEcosystems, fakeEcosystemsWith, parseSpec } from "./fake-ecosystem.js";
import { layerFakeRegistry, layerServing, makeFakeRegistry } from "./fake-registry.js";
import type { Catalog, FakeRegistryOptions } from "./fake-registry.js";

const run = <A, E>(
	effect: Effect.Effect<A, E, Registries | Progress.Progress>,
	catalog: Catalog,
	options?: Parameters<typeof layerFakeRegistry>[1],
): Promise<A> =>
	Effect.runPromise(
		effect.pipe(
			Effect.provide(
				Layer.mergeAll(layerFakeRegistry(catalog, options), Progress.layerSilent),
			),
		) as Effect.Effect<A, E, never>,
	);

const opts = (overrides: Partial<ResolveOptions> = {}): ResolveOptions => ({
	...defaultResolveOptions,
	ecosystems: fakeEcosystems,
	concurrency: 4,
	...overrides,
});

const names = (packages: ReadonlyArray<{ name: string; version: string }>): Array<string> =>
	packages.map((pkg) => `${pkg.name}@${pkg.version}`).toSorted();

/* -------------------------------------------------------------------------- */

describe("resolve — the dependency walk", () => {
	const catalog: Catalog = {
		app: { "1.0.0": { dependencies: { lib: "^1.0.0" } } },
		lib: {
			"1.0.0": { dependencies: { util: "1.0.0" } },
			"1.2.0": { dependencies: { util: "1.0.0" } },
		},
		util: { "1.0.0": {} },
	};

	it("walks transitive dependencies", async () => {
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), catalog);
		expect(names(resolution.packages)).toEqual(["app@1.0.0", "lib@1.2.0", "util@1.0.0"]);
	});

	it("records why each package is present", async () => {
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), catalog);
		const util = defined(resolution.packages.find((pkg) => pkg.name === "util"));
		expect(util.reasons).toEqual([{ _tag: "Edge", from: "lib@1.2.0", label: "prod" }]);
		const app = defined(resolution.packages.find((pkg) => pkg.name === "app"));
		expect(app.reasons).toEqual([{ _tag: "Root", spec: "app@1.0.0" }]);
	});

	it("terminates on a dependency cycle", async () => {
		const cyclic: Catalog = {
			a: { "1.0.0": { dependencies: { b: "1.0.0" } } },
			b: { "1.0.0": { dependencies: { a: "1.0.0" } } },
		};
		const resolution = await run(resolve([parseSpec("a@1.0.0")], opts()), cyclic);
		expect(names(resolution.packages)).toEqual(["a@1.0.0", "b@1.0.0"]);
	});

	it.each([
		["a parent first", { b: "1.0.0", c: "1.0.0" }],
		["the shared dependency first", { c: "1.0.0", b: "1.0.0" }],
	])(
		"records every edge to a package reached at two depths, with %s",
		async (_, dependencies) => {
			const converging: Catalog = {
				a: { "1.0.0": { dependencies } },
				b: { "1.0.0": { dependencies: { c: "1.0.0" } } },
				c: { "1.0.0": {} },
			};
			const resolution = await run(resolve([parseSpec("a@1.0.0")], opts()), converging);

			expect
				.soft(resolution.packages.map(keyOf))
				.toEqual(["fake:a@1.0.0", "fake:b@1.0.0", "fake:c@1.0.0"]);
			expect
				.soft(defined(resolution.packages.find((pkg) => pkg.name === "c")).reasons)
				.toEqual([
					{ _tag: "Edge", from: "a@1.0.0", label: "prod" },
					{ _tag: "Edge", from: "b@1.0.0", label: "prod" },
				]);
		},
	);

	it("records the edge that closes a cycle, with each package held once", async () => {
		const cyclic: Catalog = {
			a: { "1.0.0": { dependencies: { b: "1.0.0" } } },
			b: { "1.0.0": { dependencies: { a: "1.0.0", b: "1.0.0" } } },
		};
		const resolution = await run(resolve([parseSpec("a@1.0.0")], opts()), cyclic);

		expect(resolution.packages.map((pkg) => [pkg.name, pkg.reasons])).toEqual([
			[
				"a",
				[
					{ _tag: "Root", spec: "a@1.0.0" },
					{ _tag: "Edge", from: "b@1.0.0", label: "prod" },
				],
			],
			[
				"b",
				[
					{ _tag: "Edge", from: "a@1.0.0", label: "prod" },
					{ _tag: "Edge", from: "b@1.0.0", label: "prod" },
				],
			],
		]);
	});

	it("deduplicates a package reached from two roots", async () => {
		const shared: Catalog = {
			one: { "1.0.0": { dependencies: { common: "1.0.0" } } },
			two: { "1.0.0": { dependencies: { common: "1.0.0" } } },
			common: { "1.0.0": {} },
		};
		const resolution = await run(
			resolve([parseSpec("one@1.0.0"), parseSpec("two@1.0.0")], opts()),
			shared,
		);
		expect(names(resolution.packages)).toEqual(["common@1.0.0", "one@1.0.0", "two@1.0.0"]);
		expect(defined(resolution.roots[0]).closure).toContain("fake:common@1.0.0");
		expect(defined(resolution.roots[1]).closure).toContain("fake:common@1.0.0");
	});

	it("fetches each packument only once across roots", async () => {
		const shared: Catalog = {
			one: { "1.0.0": { dependencies: { common: "1.0.0" } } },
			two: { "1.0.0": { dependencies: { common: "1.0.0" } } },
			common: { "1.0.0": {} },
		};
		const { service, log } = makeFakeRegistry(shared);
		await Effect.runPromise(
			resolve([parseSpec("one@1.0.0"), parseSpec("two@1.0.0")], opts()).pipe(
				Effect.provide(Layer.mergeAll(layerServing(service), Progress.layerSilent)),
			),
		);
		expect(log.packuments.filter((n) => n === "common")).toHaveLength(1);
	});

	it("gives each root version its own closure under --all-versions", async () => {
		const versioned: Catalog = {
			pkg: {
				"1.0.0": { dependencies: { old: "1.0.0" } },
				"2.0.0": { dependencies: { fresh: "1.0.0" } },
			},
			old: { "1.0.0": {} },
			fresh: { "1.0.0": {} },
		};
		const resolution = await run(
			resolve([parseSpec("pkg@*")], opts({ allVersions: true })),
			versioned,
		);
		const root = defined(resolution.roots[0]);
		expect(root.versions).toEqual(["2.0.0", "1.0.0"]);
		expect(defined(root.closures.get("1.0.0")).toSorted()).toEqual([
			"fake:old@1.0.0",
			"fake:pkg@1.0.0",
		]);
		expect(defined(root.closures.get("2.0.0")).toSorted()).toEqual([
			"fake:fresh@1.0.0",
			"fake:pkg@2.0.0",
		]);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolve — features", () => {
	const catalog: Catalog = {
		// `lib` is reached without the feature first, and with it one level down.
		app: { "1.0.0": { dependencies: { lib: "^1.0.0", fancy: "1.0.0" } } },
		fancy: { "1.0.0": { dependencies: { lib: "with:extra@^1.0.0" } } },
		lib: { "1.0.0": { dependencies: { base: "1.0.0", addon: "only:extra@1.0.0" } } },
		base: { "1.0.0": {} },
		addon: { "1.0.0": {} },
	};

	it.each([
		["lib@1.0.0", ["base@1.0.0", "lib@1.0.0"]],
		["lib[extra]@1.0.0", ["addon@1.0.0", "base@1.0.0", "lib@1.0.0"]],
		["lib[other]@1.0.0", ["base@1.0.0", "lib@1.0.0"]],
	])("follows the edges %s asks for", async (spec, expected) => {
		const resolution = await run(resolve([parseSpec(spec)], opts()), catalog);

		expect(names(resolution.packages)).toEqual(expected);
	});

	it("expands a package once for each set of features an edge reaches it with", async () => {
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), catalog);
		const root = defined(resolution.roots[0]);

		expect
			.soft(names(resolution.packages))
			.toEqual(["addon@1.0.0", "app@1.0.0", "base@1.0.0", "fancy@1.0.0", "lib@1.0.0"]);
		expect
			.soft(root.closure.toSorted())
			.toEqual(["addon", "app", "base", "fancy", "lib"].map((name) => `fake:${name}@1.0.0`));
		expect
			.soft(defined(resolution.packages.find((pkg) => pkg.name === "lib")).reasons)
			.toEqual([
				{ _tag: "Edge", from: "app@1.0.0", label: "prod" },
				{ _tag: "Edge", from: "fancy@1.0.0", label: "prod" },
			]);
	});

	it("ends a cycle that comes back to a package with other features, and follows them", async () => {
		const cyclic: Catalog = {
			lib: { "1.0.0": { dependencies: { loop: "1.0.0", addon: "only:extra@1.0.0" } } },
			loop: { "1.0.0": { dependencies: { lib: "with:extra@1.0.0" } } },
			addon: { "1.0.0": { dependencies: { lib: "with:extra@1.0.0" } } },
		};
		const resolution = await run(resolve([parseSpec("lib@1.0.0")], opts()), cyclic);

		expect(names(resolution.packages)).toEqual(["addon@1.0.0", "lib@1.0.0", "loop@1.0.0"]);
	});

	it("records a root with its features as the spec prints", async () => {
		const resolution = await run(resolve([parseSpec("lib[extra]@1.0.0")], opts()), catalog);

		expect(defined(resolution.packages.find((pkg) => pkg.name === "lib")).reasons).toEqual([
			{ _tag: "Root", spec: "lib[extra]@1.0.0" },
		]);
	});

	it("warns about an edge its ecosystem does not require, and carries on", async () => {
		const missing: Catalog = { app: { "1.0.0": { dependencies: { gone: "1.0.0" } } } };
		const resolution = await run(
			resolve(
				[parseSpec("app@1.0.0")],
				opts({ ecosystems: fakeEcosystemsWith({ lenient: ["prod"] }) }),
			),
			missing,
		);

		expect.soft(names(resolution.packages)).toEqual(["app@1.0.0"]);
		expect
			.soft(resolution.warnings.map((warning) => warning.message))
			.toEqual([
				expect.stringContaining("Optional dependency gone@1.0.0 could not be resolved"),
			]);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolve — the version limit an ecosystem is handed", () => {
	const versioned: Catalog = { pkg: { "1.0.0": {}, "1.1.0": {}, "1.2.0": {} } };
	const every = ["1.2.0", "1.1.0", "1.0.0"];

	it.each([
		[2, 2, ["1.2.0", "1.1.0"]],
		[undefined, undefined, every],
		[0, undefined, every],
		[-1, undefined, every],
		[1.5, undefined, every],
		[Number.POSITIVE_INFINITY, undefined, every],
		[Number.NaN, undefined, every],
	])("hands maxVersions %j over as %j", async (maxVersions, handed, versions) => {
		const ecosystem = new FakeEcosystem("fake");
		const resolution = await run(
			resolve(
				[parseSpec("pkg@*")],
				opts({ ecosystems: makeEcosystems(ecosystem), allVersions: true, maxVersions }),
			),
			versioned,
		);

		// The root's own selection comes first. Each version is then pinned and
		// selected alone, which never carries a limit.
		expect.soft(ecosystem.limits[0]).toBe(handed);
		expect.soft(defined(resolution.roots[0]).versions).toEqual(versions);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolve — two ecosystems", () => {
	const catalog: Catalog = {
		app: { "1.0.0": { dependencies: { lib: "1.0.0" } } },
		lib: { "1.0.0": {} },
	};
	const ecosystems = makeEcosystems(new FakeEcosystem("fake"), [new FakeEcosystem("other")]);
	const specs = ["app@1.0.0", "other:app@1.0.0"].map((raw) =>
		Result.getOrThrow(parseRouted(raw, ecosystems)),
	);

	it("keeps one name and version in two ecosystems apart", async () => {
		const resolution = await run(resolve(specs, opts({ ecosystems })), catalog);
		expect(resolution.packages.map(keyOf).toSorted()).toEqual([
			"fake:app@1.0.0",
			"fake:lib@1.0.0",
			"other:app@1.0.0",
			"other:lib@1.0.0",
		]);
		expect(resolution.roots.map((root) => root.ecosystem)).toEqual(["fake", "other"]);
		expect(resolution.roots.map((root) => root.closure.toSorted())).toEqual([
			["fake:app@1.0.0", "fake:lib@1.0.0"],
			["other:app@1.0.0", "other:lib@1.0.0"],
		]);
	});

	it("fetches a packument once per ecosystem", async () => {
		const { service, log } = makeFakeRegistry(catalog);
		await Effect.runPromise(
			resolve([...specs, ...specs], opts({ ecosystems })).pipe(
				Effect.provide(Layer.mergeAll(layerServing(service), Progress.layerSilent)),
			),
		);
		expect(log.packuments.filter((name) => name === "lib")).toHaveLength(2);
	});

	it("names the package an edge leaves with a prefix only off the default", async () => {
		const resolution = await run(resolve(specs, opts({ ecosystems })), catalog);
		const reasonsOf = (ecosystem: string) =>
			defined(
				resolution.packages.find(
					(pkg) => pkg.ecosystem === ecosystem && pkg.name === "lib",
				),
			).reasons;
		expect(reasonsOf("fake")).toEqual([{ _tag: "Edge", from: "app@1.0.0", label: "prod" }]);
		expect(reasonsOf("other")).toEqual([
			{ _tag: "Edge", from: "other:app@1.0.0", label: "prod" },
		]);
	});

	it("hands each edge and the package it led to back to the ecosystem the package names", async () => {
		const fake = new FakeEcosystem("fake");
		const other = new FakeEcosystem("other");
		const routed = makeEcosystems(fake, [other]);
		const apart: Catalog = {
			one: { "1.0.0": { optionalDependencies: { "one-dep": "1.0.0" } } },
			two: { "1.0.0": { optionalDependencies: { "two-dep": "1.0.0" } } },
			"one-dep": { "1.0.0": {} },
			"two-dep": { "1.0.0": {} },
		};
		const roots = ["one@1.0.0", "other:two@1.0.0"].map((raw) =>
			Result.getOrThrow(parseRouted(raw, routed)),
		);

		await run(resolve(roots, opts({ ecosystems: routed })), apart);

		expect.soft([...fake.edges]).toEqual(["one-dep"]);
		expect.soft(fake.judged).toEqual(["one-dep"]);
		expect.soft([...other.edges]).toEqual(["two-dep"]);
		expect.soft(other.judged).toEqual(["two-dep"]);
	});

	it("orders packages by ecosystem, then name, then the ecosystem's version order", async () => {
		const versioned: Catalog = {
			lib: { "9.0.0": {}, "10.0.0": {} },
			app: { "1.0.0": {} },
		};
		const roots = ["lib@*", "other:lib@*", "other:app@1.0.0"].map((raw) =>
			Result.getOrThrow(parseRouted(raw, ecosystems)),
		);

		const resolution = await run(
			resolve(roots, opts({ ecosystems, allVersions: true })),
			versioned,
		);

		expect(resolution.packages.map(keyOf)).toEqual([
			"fake:lib@9.0.0",
			"fake:lib@10.0.0",
			"other:app@1.0.0",
			"other:lib@9.0.0",
			"other:lib@10.0.0",
		]);
	});

	it("asks each package's own ecosystem to select and to order its versions", async () => {
		const routed = makeEcosystems(new FakeEcosystem("fake"), [
			new FakeEcosystem("other", { oldestFirst: true }),
		]);
		const versioned: Catalog = {
			app: { "1.0.0": { dependencies: { lib: "^1" } } },
			lib: { "1.0.0": {}, "1.5.0": {} },
			tool: { "2.0.0": {}, "3.0.0": {} },
		};
		const roots = ["app@1.0.0", "tool@*", "other:app@1.0.0", "other:tool@*"].map((raw) =>
			Result.getOrThrow(parseRouted(raw, routed)),
		);

		const resolution = await run(
			resolve(roots, opts({ ecosystems: routed, allVersions: true })),
			versioned,
		);

		// A root's range, selected by its own ecosystem.
		expect
			.soft(resolution.roots.map((root) => root.versions))
			.toEqual([["1.0.0"], ["3.0.0", "2.0.0"], ["1.0.0"], ["2.0.0", "3.0.0"]]);
		// A dependency's range, selected by the ecosystem of the package that asked.
		expect.soft(resolution.roots.map((root) => root.closure.toSorted())).toEqual([
			["fake:app@1.0.0", "fake:lib@1.5.0"],
			["fake:tool@2.0.0", "fake:tool@3.0.0"],
			["other:app@1.0.0", "other:lib@1.0.0"],
			["other:tool@2.0.0", "other:tool@3.0.0"],
		]);
		expect
			.soft(resolution.packages.map(keyOf))
			.toEqual([
				"fake:app@1.0.0",
				"fake:lib@1.5.0",
				"fake:tool@2.0.0",
				"fake:tool@3.0.0",
				"other:app@1.0.0",
				"other:lib@1.0.0",
				"other:tool@3.0.0",
				"other:tool@2.0.0",
			]);
	});

	const fake = new FakeEcosystem("fake");
	const pinned = new FakeEcosystem("pinned", { separator: "==" });

	it.each([
		{
			ecosystems: makeEcosystems(fake, [pinned]),
			labels: ["app@1.0.0", "lib@1.0.0", "pinned:app==1.0.0", "pinned:lib==1.0.0"],
		},
		{
			ecosystems: makeEcosystems(pinned, [fake]),
			labels: ["app==1.0.0", "fake:app@1.0.0", "fake:lib@1.0.0", "lib==1.0.0"],
		},
	])(
		"labels each resolved package by the print rule, with $ecosystems.default.id the default",
		async ({ ecosystems: routed, labels }) => {
			const roots = ["fake:app@1.0.0", "pinned:app@1.0.0"].map((raw) =>
				Result.getOrThrow(parseRouted(raw, routed)),
			);
			const events = await Effect.runPromise(
				Effect.gen(function* () {
					const collector = yield* Progress.makeCollector;
					yield* resolve(roots, opts({ ecosystems: routed })).pipe(
						Effect.provide(Layer.mergeAll(layerFakeRegistry(catalog), collector.layer)),
					);
					return yield* collector.events;
				}),
			);
			const resolved = events.flatMap((event) =>
				event._tag === "PackageResolved" ? [event] : [],
			);

			expect.soft(resolved.map((event) => event.label).toSorted()).toEqual(labels);
			expect
				.soft(
					resolved
						.map((event) => `${event.ecosystem} ${event.name} ${event.version}`)
						.toSorted(),
				)
				.toEqual([
					"fake app 1.0.0",
					"fake lib 1.0.0",
					"pinned app 1.0.0",
					"pinned lib 1.0.0",
				]);
		},
	);

	it("names a missing optional dependency in its own ecosystem", async () => {
		const optional: Catalog = {
			app: { "1.0.0": { optionalDependencies: { ghost: "1.0.0" } } },
		};
		const resolution = await run(resolve(specs, opts({ ecosystems })), optional);
		const skipped = resolution.warnings
			.map((warning) => warning.message)
			.filter((message) => message.startsWith("Optional dependency"));
		expect(skipped).toHaveLength(2);
		expect(skipped[0]).toMatch(/^Optional dependency ghost@1\.0\.0 could not be resolved/);
		expect(skipped[1]).toMatch(
			/^Optional dependency other:ghost@1\.0\.0 could not be resolved/,
		);
	});

	it("names a dependency no registry serves in its own ecosystem", async () => {
		const unsupported: Catalog = {
			app: { "1.0.0": { dependencies: { ws: "workspace:*" } } },
		};
		const resolution = await run(resolve(specs, opts({ ecosystems })), unsupported);
		const skipped = resolution.warnings
			.map((warning) => warning.message)
			.filter((message) => message.startsWith("Skipped"));
		expect(skipped).toHaveLength(2);
		expect(skipped[0]).toMatch(/^Skipped ws@workspace:\* /);
		expect(skipped[1]).toMatch(/^Skipped other:ws@workspace:\* /);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolve — optional dependencies", () => {
	// Per-platform binaries, as esbuild publishes them. The machine that bundles must not decide
	// which are kept.
	const catalog: Catalog = {
		bundler: {
			"1.0.0": {
				optionalDependencies: {
					"bin-linux-x64": "1.0.0",
					"bin-darwin-arm64": "1.0.0",
					"bin-win32-x64": "1.0.0",
				},
			},
		},
		"bin-linux-x64": { "1.0.0": { platforms: ["linux-x64"] } },
		"bin-darwin-arm64": { "1.0.0": { platforms: ["darwin-arm64"] } },
		"bin-win32-x64": { "1.0.0": { platforms: ["win32-x64"] } },
	};

	it("includes every platform by default", async () => {
		const resolution = await run(resolve([parseSpec("bundler@1.0.0")], opts()), catalog);
		expect(names(resolution.packages)).toEqual([
			"bin-darwin-arm64@1.0.0",
			"bin-linux-x64@1.0.0",
			"bin-win32-x64@1.0.0",
			"bundler@1.0.0",
		]);
	});

	it("narrows when --platform is given", async () => {
		const resolution = await run(
			resolve(
				[parseSpec("bundler@1.0.0")],
				opts({ ecosystems: fakeEcosystemsWith({ platforms: ["linux-x64"] }) }),
			),
			catalog,
		);
		expect(names(resolution.packages)).toEqual(["bin-linux-x64@1.0.0", "bundler@1.0.0"]);
	});

	it("skips optional dependencies entirely with --no-optional", async () => {
		const resolution = await run(
			resolve(
				[parseSpec("bundler@1.0.0")],
				opts({ ecosystems: fakeEcosystemsWith({ skip: ["optional"] }) }),
			),
			catalog,
		);
		expect(names(resolution.packages)).toEqual(["bundler@1.0.0"]);
	});

	it("warns and continues when an optional dependency is missing", async () => {
		const broken: Catalog = {
			app: { "1.0.0": { optionalDependencies: { ghost: "1.0.0" } } },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), broken);
		expect(names(resolution.packages)).toEqual(["app@1.0.0"]);
		expect(resolution.warnings.some((w) => w.message.includes("ghost"))).toBe(true);
	});

	// One target, asked for along an optional edge and then a required one.
	it("keeps a package a required edge needs after an optional edge to it was narrowed away", async () => {
		const shared: Catalog = {
			app: { "1.0.0": { dependencies: { first: "1.0.0", second: "1.0.0" } } },
			first: { "1.0.0": { optionalDependencies: { binding: "1.0.0" } } },
			second: { "1.0.0": { dependencies: { binding: "1.0.0" } } },
			binding: { "1.0.0": { platforms: ["darwin-arm64"] } },
		};
		const resolution = await run(
			resolve(
				[parseSpec("app@1.0.0")],
				opts({ ecosystems: fakeEcosystemsWith({ platforms: ["linux-x64"] }) }),
			),
			shared,
		);
		expect
			.soft(names(resolution.packages))
			.toEqual(["app@1.0.0", "binding@1.0.0", "first@1.0.0", "second@1.0.0"]);
		expect
			.soft(defined(resolution.packages.find((pkg) => pkg.name === "binding")).reasons)
			.toEqual([{ _tag: "Edge", from: "second@1.0.0", label: "prod" }]);
	});

	it("gives no reason for an optional edge narrowed away from a package a required edge brought", async () => {
		const shared: Catalog = {
			app: { "1.0.0": { dependencies: { binding: "1.0.0", loader: "1.0.0" } } },
			loader: { "1.0.0": { optionalDependencies: { binding: "1.0.0" } } },
			binding: { "1.0.0": { platforms: ["darwin-arm64"] } },
		};
		const resolution = await run(
			resolve(
				[parseSpec("app@1.0.0")],
				opts({ ecosystems: fakeEcosystemsWith({ platforms: ["linux-x64"] }) }),
			),
			shared,
		);

		expect(defined(resolution.packages.find((pkg) => pkg.name === "binding")).reasons).toEqual([
			{ _tag: "Edge", from: "app@1.0.0", label: "prod" },
		]);
	});

	it("selects a target once however many edges ask for it, and judges every edge", async () => {
		const optional = { optionalDependencies: { binding: "^1" } };
		const fanned: Catalog = {
			app: {
				"1.0.0": {
					dependencies: { one: "1.0.0", two: "1.0.0", three: "1.0.0", last: "1.0.0" },
				},
			},
			one: { "1.0.0": optional },
			two: { "1.0.0": optional },
			three: { "1.0.0": optional },
			last: { "1.0.0": { dependencies: { binding: "^1" } } },
			binding: {
				"1.0.0": { platforms: ["darwin-arm64"] },
				"1.1.0": { platforms: ["darwin-arm64"] },
			},
		};
		const ecosystem = new FakeEcosystem("fake", { platforms: ["linux-x64"] });

		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], opts({ ecosystems: makeEcosystems(ecosystem) })),
			fanned,
		);

		expect.soft(ecosystem.selected.filter((name) => name === "binding")).toHaveLength(1);
		expect.soft(ecosystem.judged.filter((name) => name === "binding")).toHaveLength(4);
		expect.soft(names(resolution.packages)).toContain("binding@1.1.0");
	});

	it.each([
		[
			"a wave later",
			{
				app: {
					"1.0.0": {
						dependencies: { later: "1.0.0" },
						optionalDependencies: { ghost: "1.0.0" },
					},
				},
				later: { "1.0.0": { dependencies: { ghost: "1.0.0" } } },
			},
		],
		[
			"in the same wave",
			{
				app: { "1.0.0": { dependencies: { first: "1.0.0", second: "1.0.0" } } },
				first: { "1.0.0": { optionalDependencies: { ghost: "1.0.0" } } },
				second: { "1.0.0": { dependencies: { ghost: "1.0.0" } } },
			},
		],
	])(
		"fails on a required edge to a target an optional edge could not resolve, %s",
		async (_, broken: Catalog) => {
			const { service, log } = makeFakeRegistry(broken);
			const failed = Effect.runPromise(
				resolve([parseSpec("app@1.0.0")], opts()).pipe(
					Effect.provide(Layer.mergeAll(layerServing(service), Progress.layerSilent)),
				),
			);
			await expect.soft(failed).rejects.toThrow('Package "ghost" was not found');
			expect.soft(log.packuments.filter((name) => name === "ghost")).toHaveLength(1);
		},
	);

	it("still fails when a required dependency is missing", async () => {
		const broken: Catalog = { app: { "1.0.0": { dependencies: { ghost: "1.0.0" } } } };
		await expect(run(resolve([parseSpec("app@1.0.0")], opts()), broken)).rejects.toThrow(
			'Package "ghost" was not found',
		);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolve — peer dependencies", () => {
	const catalog: Catalog = {
		plugin: { "1.0.0": { peerDependencies: { host: "^1.0.0" } } },
		host: { "1.0.0": {} },
	};

	it("follows peers", async () => {
		const resolution = await run(resolve([parseSpec("plugin@1.0.0")], opts()), catalog);
		expect(names(resolution.packages)).toEqual(["host@1.0.0", "plugin@1.0.0"]);
	});

	it("skips all peers with --no-peer", async () => {
		const resolution = await run(
			resolve(
				[parseSpec("plugin@1.0.0")],
				opts({ ecosystems: fakeEcosystemsWith({ skip: ["peer"] }) }),
			),
			catalog,
		);
		expect(names(resolution.packages)).toEqual(["plugin@1.0.0"]);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolve — unfetchable dependency specifiers", () => {
	it("warns about git, file and workspace edges instead of crashing", async () => {
		const catalog: Catalog = {
			app: {
				"1.0.0": {
					dependencies: {
						fine: "1.0.0",
						fromGit: "git+https://github.com/x/y.git",
						local: "file:../thing",
						ws: "workspace:*",
					},
				},
			},
			fine: { "1.0.0": {} },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), catalog);
		expect(names(resolution.packages)).toEqual(["app@1.0.0", "fine@1.0.0"]);
		expect(resolution.warnings).toHaveLength(3);
	});

	it("follows an edge to the package its ecosystem says it names", async () => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { lodash4: "alias:lodash@^4.0.0" } } },
			lodash: { "4.17.21": {} },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), catalog);
		expect(names(resolution.packages)).toEqual(["app@1.0.0", "lodash@4.17.21"]);
	});
});

/* -------------------------------------------------------------------------- */

/** Options for a fake ecosystem that installs into `environments`. */
const inEnvironments = (environments: ReadonlyArray<string>, oneVersion = false) =>
	opts({ ecosystems: fakeEcosystemsWith({ environments, oneVersion }) });

/** As `inEnvironments`, for an ecosystem whose installations hold one version of each package. */
const inOne = (environments: ReadonlyArray<string>) => inEnvironments(environments, true);

describe("recordResolved — environments", () => {
	const base: Omit<ResolvedPackage, "reasons"> = {
		ecosystem: "fake",
		name: "lib",
		version: "1.0.0",
		manifest: {
			name: "lib",
			version: "1.0.0",
			edges: [],
			metadata: {},
			dists: [{ tarball: "t", filename: "f", hashes: [] }],
		},
		registry: "r",
	};
	const reason = { _tag: "Root", spec: "lib" } as const;
	const merged = (
		first: ReadonlyArray<string> | undefined,
		second: ReadonlyArray<string> | undefined,
	) => {
		const resolved = new Map<string, ResolvedPackage>();
		recordResolved(
			resolved,
			"k",
			{ ...base, ...(first === undefined ? {} : { environments: first }) },
			reason,
		);
		recordResolved(
			resolved,
			"k",
			{ ...base, ...(second === undefined ? {} : { environments: second }) },
			reason,
		);
		return resolved.get("k")?.environments;
	};

	it.each([
		[["a"], ["b"], ["a", "b"]],
		[["a"], ["a"], ["a"]],
		[undefined, ["b"], undefined],
		[["a"], undefined, undefined],
	] as const)("merges %j with %j as %j", (first, second, expected) => {
		expect(merged(first, second)).toEqual(expected);
	});
});

describe("resolve — environments", () => {
	it("walks a root in each environment and bundles the union", async () => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { old: "in:legacy@1.0.0", new: "in:current@1.0.0" } } },
			old: { "1.0.0": {} },
			new: { "1.0.0": {} },
		};
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inEnvironments(["current", "legacy"])),
			catalog,
		);

		expect.soft(names(resolution.packages)).toEqual(["app@1.0.0", "new@1.0.0", "old@1.0.0"]);
		expect
			.soft(defined(resolution.roots[0]).closure.toSorted())
			.toEqual(["fake:app@1.0.0", "fake:new@1.0.0", "fake:old@1.0.0"]);
		expect.soft(resolution.warnings).toEqual([]);
	});

	it("hands every edge the environment its walk is in", async () => {
		const ecosystem = new FakeEcosystem("fake", { environments: ["current", "legacy"] });
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { lib: "1.0.0" } } },
			lib: { "1.0.0": {} },
		};
		await run(
			resolve([parseSpec("app@1.0.0")], opts({ ecosystems: makeEcosystems(ecosystem) })),
			catalog,
		);

		expect(ecosystem.followedIn).toEqual(["current", "legacy"]);
	});

	it("selects a root's versions for each environment", async () => {
		const catalog: Catalog = {
			lib: {
				"1.0.0": { environments: ["legacy"] },
				"2.0.0": { environments: ["current"] },
			},
		};
		const resolution = await run(
			resolve([parseSpec("lib@*")], inEnvironments(["current", "legacy"])),
			catalog,
		);
		const root = defined(resolution.roots[0]);

		expect.soft(root.versions).toEqual(["2.0.0", "1.0.0"]);
		expect.soft([...root.closures.keys()]).toEqual(["2.0.0", "1.0.0"]);
		expect.soft(names(resolution.packages)).toEqual(["lib@1.0.0", "lib@2.0.0"]);
	});

	it("records the environments each package was resolved in, and bundles the files its ecosystem keeps for them", async () => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { lib: "in:current@1.0.0" } } },
			lib: {
				"1.0.0": {
					files: [
						{ filename: "lib-1.0.0.current.tgz" },
						{ filename: "lib-1.0.0.legacy.tgz" },
						{ filename: "lib-1.0.0.tgz" },
					],
				},
			},
		};
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inEnvironments(["current", "legacy"])),
			catalog,
		);
		const [app, lib] = resolution.packages;

		expect.soft(app?.environments).toEqual(["current", "legacy"]);
		expect.soft(lib?.environments).toEqual(["current"]);
		expect
			.soft(lib?.manifest.dists.map((dist) => dist.filename))
			.toEqual(["lib-1.0.0.current.tgz", "lib-1.0.0.tgz"]);
		expect.soft(resolution.warnings).toEqual([]);
	});

	it("bundles every file of a package its ecosystem keeps none of, and says so", async () => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { lib: "in:current@1.0.0" } } },
			lib: { "1.0.0": { files: [{ filename: "lib-1.0.0.legacy.tgz" }] } },
		};
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inEnvironments(["current", "legacy"])),
			catalog,
		);

		expect
			.soft(resolution.packages[1]?.manifest.dists.map((dist) => dist.filename))
			.toEqual(["lib-1.0.0.legacy.tgz"]);
		expect.soft(resolution.warnings).toEqual([
			{
				from: "lib@1.0.0",
				message:
					"lib@1.0.0 publishes no file for current, so every file it publishes is bundled.",
			},
		]);
	});

	it("fails on a package whose files its ecosystem refuses, giving the reason", async () => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { lib: "1.0.0" } } },
			lib: { "1.0.0": { files: [{ filename: "lib-1.0.0.refused.tgz" }] } },
		};
		const error = await run(
			Effect.flip(resolve([parseSpec("app@1.0.0")], inEnvironments(["current"]))),
			catalog,
		);

		expect.soft(error).toBeInstanceOf(FilesRefusedError);
		expect
			.soft(error.message)
			.toBe("No file of lib@1.0.0 can be bundled: its files are refused");
	});

	it("fails on a package whose kept files its ecosystem says leave it short, giving the reason", async () => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { lib: "1.0.0" } } },
			lib: { "1.0.0": { files: [{ filename: "lib-1.0.0.missing.tgz" }] } },
		};
		const error = await run(
			Effect.flip(resolve([parseSpec("app@1.0.0")], inEnvironments(["current"]))),
			catalog,
		);

		expect.soft(error).toBeInstanceOf(FilesMissingError);
		expect.soft(error.message).toBe("lib@1.0.0 cannot be bundled: a file is missing");
	});

	it("warns about each kept file that is built where it installs, with what its registry reads the build needs", async () => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { lib: "1.0.0", other: "1.0.0" } } },
			lib: {
				"1.0.0": {
					files: [{ filename: "lib-1.0.0.built.tgz" }, { filename: "lib-1.0.0.tgz" }],
				},
			},
			other: { "1.0.0": { files: [{ filename: "other-1.0.0.built.tgz" }] } },
		};
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inEnvironments(["current"])),
			catalog,
			{
				buildRequirements: {
					"lib-1.0.0.built.tgz": { _tag: "Read", requirements: ["tool@^1", "helper@*"] },
					"other-1.0.0.built.tgz": "unreachable",
				},
			},
		);

		expect(resolution.warnings).toEqual([
			{
				from: "lib@1.0.0",
				message:
					"lib-1.0.0.built.tgz of lib@1.0.0 is built when it is installed. What building it needs is not bundled: tool@^1, helper@*.",
			},
			{
				from: "other@1.0.0",
				message:
					"other-1.0.0.built.tgz of other@1.0.0 is built when it is installed. What building it needs is not bundled: unknown (Cannot reach registry https://fake.registry.test/: connection reset).",
			},
		]);
	});

	it("says a registry that cannot read what a build needs does not", async () => {
		const resolution = await run(
			resolve([parseSpec("lib@1.0.0")], inEnvironments(["current"])),
			{ lib: { "1.0.0": { files: [{ filename: "lib-1.0.0.built.tgz" }] } } },
		);

		expect(resolution.warnings.map((warning) => warning.message)).toEqual([
			"lib-1.0.0.built.tgz of lib@1.0.0 is built when it is installed. What building it needs is not bundled: unknown (its registry does not read them).",
		]);
	});

	it("records no environment for a package of an ecosystem with one", async () => {
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), {
			app: { "1.0.0": { dependencies: { lib: "1.0.0" } } },
			lib: { "1.0.0": {} },
		});

		expect(resolution.packages.map((pkg) => pkg.environments)).toEqual([undefined, undefined]);
	});

	it("lists a root's versions best first, whichever environment selected each", async () => {
		const catalog: Catalog = {
			lib: {
				"1.0.0": { environments: ["current"] },
				"2.0.0": { environments: ["legacy"] },
			},
		};
		const resolution = await run(
			resolve([parseSpec("lib@*")], inEnvironments(["current", "legacy"])),
			catalog,
		);
		const root = defined(resolution.roots[0]);

		expect.soft(root.versions).toEqual(["2.0.0", "1.0.0"]);
		expect.soft([...root.closures.keys()]).toEqual(["2.0.0", "1.0.0"]);
		expect.soft(names(resolution.packages)).toEqual(["lib@1.0.0", "lib@2.0.0"]);
	});

	it("leaves out an environment a root cannot be resolved in, with nothing its walk found", async () => {
		const catalog: Catalog = {
			app: {
				"1.0.0": { dependencies: { first: "in:legacy@1.0.0", dep: "^1.0.0" } },
			},
			first: { "1.0.0": {} },
			dep: { "1.0.0": { environments: ["current"] } },
		};
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inEnvironments(["current", "legacy"])),
			catalog,
		);

		expect.soft(names(resolution.packages)).toEqual(["app@1.0.0", "dep@1.0.0"]);
		expect.soft(resolution.warnings).toEqual([
			{
				from: "app@1.0.0",
				message:
					'app@1.0.0 is not bundled for legacy: No published version of dep satisfies "^1.0.0" for legacy. Most recent published versions: 1.0.0',
			},
		]);
	});

	it.each([
		["one environment", ["legacy"]],
		["every environment", ["legacy", "older"]],
	])("fails when a root cannot be resolved in %s", async (_, environments) => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { dep: "^1.0.0" } } },
			dep: { "1.0.0": { environments: ["current"] } },
		};

		await expect(
			run(resolve([parseSpec("app@1.0.0")], inEnvironments(environments)), catalog),
		).rejects.toThrow('No published version of dep satisfies "^1.0.0" for legacy.');
	});

	it("walks a root only in the environments its condition holds in", async () => {
		const catalog: Catalog = {
			lib: {
				"1.0.0": { environments: ["legacy"] },
				"2.0.0": { environments: ["current"] },
			},
		};
		const resolution = await run(
			resolve([parseSpec("lib@* if legacy")], inEnvironments(["current", "legacy"])),
			catalog,
		);

		expect.soft(names(resolution.packages)).toEqual(["lib@1.0.0"]);
		expect
			.soft(defined(resolution.packages[0]).reasons)
			.toEqual([{ _tag: "Root", spec: "lib@* if legacy" }]);
	});

	it("refuses a root whose condition holds in no environment, before asking the registry", async () => {
		const registry = makeFakeRegistry({ lib: { "1.0.0": {} } });

		await expect(
			Effect.runPromise(
				resolve(
					[parseSpec("lib@1.0.0 if older")],
					inEnvironments(["current", "legacy"]),
				).pipe(
					Effect.provide(
						Layer.mergeAll(layerServing(registry.service), Progress.layerSilent),
					),
				),
			),
		).rejects.toThrow(
			'Invalid package spec "lib@1.0.0 if older": it applies in none of the environments the run resolves for: current, legacy',
		);
		expect(registry.log.packuments).toEqual([]);
	});

	it("fails at once on a failure no environment decides, though another environment resolves", async () => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { ghost: "in:legacy@1.0.0" } } },
		};

		await expect(
			run(resolve([parseSpec("app@1.0.0")], inEnvironments(["current", "legacy"])), catalog),
		).rejects.toThrow(PackageNotFoundError);
	});
});

describe("resolve — the environments a root keeps", () => {
	// `native` does not suit `legacy`, so a root that reaches it there leaves `legacy` out.
	const catalog: Catalog = {
		app: {
			"1.0.0": {
				dependencies: { native: "1.0.0", shim: "in:legacy@1.0.0", lib: "1.0.0" },
			},
		},
		other: { "1.0.0": { dependencies: { lib: "1.0.0" } } },
		native: { "1.0.0": { unsuited: ["legacy"] } },
		shim: { "1.0.0": { deprecated: "use the platform's own" } },
		lib: {
			"1.0.0": {
				dependencies: { helper: "in:legacy@1.0.0" },
				files: [
					{ filename: "lib-1.0.0.current.tgz" },
					{ filename: "lib-1.0.0.legacy.tgz" },
				],
			},
		},
		helper: { "1.0.0": {} },
	};
	const environments = ["current", "legacy"];

	it("drops for a root the environments its ecosystem leaves out, with what only they reached", async () => {
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inEnvironments(environments)),
			catalog,
		);
		const root = defined(resolution.roots[0]);

		expect.soft(names(resolution.packages)).toEqual(["app@1.0.0", "lib@1.0.0", "native@1.0.0"]);
		expect
			.soft(root.closure.toSorted())
			.toEqual(["fake:app@1.0.0", "fake:lib@1.0.0", "fake:native@1.0.0"]);
		expect.soft(root.environments).toEqual(["current"]);
		expect
			.soft(root.leftOut)
			.toEqual([{ environment: "legacy", reason: "native@1.0.0 does not suit legacy" }]);
		expect
			.soft(resolution.packages.map((pkg) => pkg.environments))
			.toEqual([["current"], ["current"], ["current"]]);
		expect
			.soft(resolution.packages[1]?.manifest.dists.map((dist) => dist.filename))
			.toEqual(["lib-1.0.0.current.tgz"]);
		expect.soft(resolution.warnings).toEqual([]);
	});

	it("keeps an environment one root drops where another root keeps it", async () => {
		const resolution = await run(
			resolve(
				[parseSpec("app@1.0.0"), parseSpec("other@1.0.0")],
				inEnvironments(environments),
			),
			catalog,
		);
		const lib = resolution.packages.find((pkg) => pkg.name === "lib");
		const helper = resolution.packages.find((pkg) => pkg.name === "helper");

		expect
			.soft(resolution.roots.map((root) => root.environments))
			.toEqual([["current"], ["current", "legacy"]]);
		expect.soft(lib?.environments).toEqual(["current", "legacy"]);
		expect.soft(lib?.reasons).toEqual([
			{ _tag: "Edge", from: "app@1.0.0", label: "prod" },
			{ _tag: "Edge", from: "other@1.0.0", label: "prod" },
		]);
		expect.soft(helper?.reasons).toEqual([{ _tag: "Edge", from: "lib@1.0.0", label: "prod" }]);
		expect.soft(names(resolution.packages)).not.toContain("shim@1.0.0");
	});

	it("keeps every environment, and says why, when its ecosystem would leave out all of them", async () => {
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inEnvironments(["legacy"])),
			{
				app: { "1.0.0": { dependencies: { native: "1.0.0" } } },
				native: { "1.0.0": { unsuited: ["legacy"] } },
			},
		);

		expect.soft(names(resolution.packages)).toEqual(["app@1.0.0", "native@1.0.0"]);
		expect.soft(defined(resolution.roots[0]).environments).toEqual(["legacy"]);
		expect.soft(resolution.warnings).toEqual([
			{
				from: "app@1.0.0",
				message:
					"app@1.0.0 is bundled for every environment it was resolved in, though none suits every package it needs: native@1.0.0 does not suit legacy.",
			},
		]);
	});

	it("drops a reason a package gave that only a left-out environment reached", async () => {
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inEnvironments(environments)),
			{
				app: {
					"1.0.0": {
						dependencies: { native: "1.0.0", shim: "in:legacy@1.0.0", lib: "1.0.0" },
					},
				},
				native: { "1.0.0": { unsuited: ["legacy"] } },
				shim: { "1.0.0": { dependencies: { lib: "1.0.0" } } },
				lib: { "1.0.0": {} },
			},
		);

		expect
			.soft(resolution.packages.find((pkg) => pkg.name === "lib")?.reasons)
			.toEqual([{ _tag: "Edge", from: "app@1.0.0", label: "prod" }]);
		expect.soft(names(resolution.packages)).not.toContain("shim@1.0.0");
	});

	// `shim` leads to `lib` only in `legacy`, and both packages stay for `current`.
	it.each([
		["dropped where every root leaves it out", ["app@1.0.0"], ["app@1.0.0"]],
		[
			"kept where another root keeps it",
			["app@1.0.0", "other@1.0.0"],
			["app@1.0.0", "shim@1.0.0"],
		],
		[
			"kept whichever root comes first",
			["other@1.0.0", "app@1.0.0"],
			["shim@1.0.0", "app@1.0.0"],
		],
	])(
		"judges a reason only one environment gives by the roots that keep it: %s",
		async (_, specs, from) => {
			const resolution = await run(
				resolve(specs.map(parseSpec), inEnvironments(environments)),
				{
					app: {
						"1.0.0": { dependencies: { native: "1.0.0", shim: "1.0.0", lib: "1.0.0" } },
					},
					other: { "1.0.0": { dependencies: { shim: "1.0.0" } } },
					native: { "1.0.0": { unsuited: ["legacy"] } },
					shim: { "1.0.0": { dependencies: { lib: "in:legacy@1.0.0" } } },
					lib: { "1.0.0": {} },
				},
			);

			expect(resolution.packages.find((pkg) => pkg.name === "lib")?.reasons).toEqual(
				from.map((parent) => ({ _tag: "Edge", from: parent, label: "prod" })),
			);
		},
	);

	describe("for each version of a root", () => {
		const every = (versions: Catalog, resolvedIn: ReadonlyArray<string>) =>
			run(
				resolve(
					[parseSpec("lib@*")],
					opts({
						ecosystems: fakeEcosystemsWith({ environments: resolvedIn }),
						allVersions: true,
					}),
				),
				versions,
			);

		it("drops an environment only for the versions it does not suit", async () => {
			const resolution = await every(
				{ lib: { "1.0.0": { unsuited: ["legacy"] }, "2.0.0": {} } },
				["current", "legacy"],
			);
			const root = defined(resolution.roots[0]);

			expect.soft(root.environments).toEqual(["current", "legacy"]);
			expect.soft(root.leftOut).toBeUndefined();
			expect.soft(resolution.packages.map((pkg) => [pkg.version, pkg.environments])).toEqual([
				["1.0.0", ["current"]],
				["2.0.0", ["current", "legacy"]],
			]);
		});

		it("leaves an environment out of the root when no version suits it", async () => {
			const resolution = await every(
				{ lib: { "1.0.0": { unsuited: ["legacy"] }, "2.0.0": { unsuited: ["legacy"] } } },
				["current", "legacy"],
			);
			const root = defined(resolution.roots[0]);

			expect.soft(root.environments).toEqual(["current"]);
			expect
				.soft(root.leftOut)
				.toEqual([{ environment: "legacy", reason: "lib@2.0.0 does not suit legacy" }]);
		});

		it("keeps a version that suits none of its environments in them, beside one that suits its own", async () => {
			const resolution = await every(
				{
					lib: {
						"1.0.0": {
							environments: ["legacy"],
							unsuited: ["legacy"],
							dependencies: { dep: "1.0.0" },
						},
						"2.0.0": { environments: ["current"] },
					},
					dep: { "1.0.0": {} },
				},
				["current", "legacy"],
			);
			const environmentsOf = (name: string, version: string) =>
				resolution.packages.find((pkg) => pkg.name === name && pkg.version === version)
					?.environments;

			expect.soft(environmentsOf("lib", "1.0.0")).toEqual(["legacy"]);
			expect.soft(environmentsOf("dep", "1.0.0")).toEqual(["legacy"]);
			expect.soft(environmentsOf("lib", "2.0.0")).toEqual(["current"]);
			expect.soft(defined(resolution.roots[0]).leftOut).toBeUndefined();
			expect.soft(resolution.warnings).toEqual([
				{
					from: "lib@*",
					message:
						"lib@* is bundled at 1.0.0 for every environment that version was resolved in, though none suits every package it needs: lib@1.0.0 does not suit legacy.",
				},
			]);
		});

		it("warns once for the versions that suit none, keeping each everywhere", async () => {
			const resolution = await every(
				{ lib: { "1.0.0": { unsuited: ["legacy"] }, "2.0.0": { unsuited: ["legacy"] } } },
				["legacy"],
			);

			expect.soft(names(resolution.packages)).toEqual(["lib@1.0.0", "lib@2.0.0"]);
			expect.soft(resolution.warnings).toEqual([
				{
					from: "lib@*",
					message:
						"lib@* is bundled at 2.0.0 and 1.0.0 for every environment those versions were resolved in, though none suits every package they need: lib@2.0.0 does not suit legacy; lib@1.0.0 does not suit legacy.",
				},
			]);
		});
	});

	it("records no environment for a root of an ecosystem with one", async () => {
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), {
			app: { "1.0.0": {} },
		});

		expect(defined(resolution.roots[0]).environments).toBeUndefined();
	});

	it("reads a version's edges in each environment from the file its ecosystem names first there", async () => {
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inEnvironments(environments)),
			{
				app: {
					"1.0.0": {
						perFile: true,
						files: [
							{
								filename: "app-1.0.0.current.tgz",
								dependencies: { modern: "1.0.0" },
							},
							{
								filename: "app-1.0.0.legacy.tgz",
								dependencies: { backport: "1.0.0" },
							},
						],
					},
				},
				modern: { "1.0.0": {} },
				backport: { "1.0.0": {} },
			},
		);
		const environmentsOf = (name: string) =>
			resolution.packages.find((pkg) => pkg.name === name)?.environments;

		expect.soft(environmentsOf("modern")).toEqual(["current"]);
		expect.soft(environmentsOf("backport")).toEqual(["legacy"]);
	});
});

describe("resolve — one version in an environment", () => {
	// `a` and `b` both reach `lib`, and the one version both accept is neither's best match.
	const catalog: Catalog = {
		app: { "1.0.0": { dependencies: { a: "1.0.0", b: "1.0.0" } } },
		a: { "1.0.0": { dependencies: { lib: "!1.1.0" } } },
		b: { "1.0.0": { dependencies: { lib: "^1.0.0" } } },
		lib: {
			"1.0.0": { dependencies: { extra: "1.0.0" } },
			"1.1.0": {},
			"2.0.0": {},
		},
		extra: { "1.0.0": {} },
	};

	it("takes each edge's best match and the best version satisfying all of them", async () => {
		const resolution = await run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), catalog);

		expect
			.soft(names(resolution.packages))
			.toEqual([
				"a@1.0.0",
				"app@1.0.0",
				"b@1.0.0",
				"extra@1.0.0",
				"lib@1.0.0",
				"lib@1.1.0",
				"lib@2.0.0",
			]);
		expect
			.soft(
				defined(
					resolution.packages.find(
						(pkg) => pkg.name === "lib" && pkg.version === "1.0.0",
					),
				).reasons,
			)
			.toEqual([
				{ _tag: "Edge", from: "a@1.0.0", label: "prod" },
				{ _tag: "Edge", from: "b@1.0.0", label: "prod" },
			]);
		expect.soft(resolution.warnings).toEqual([]);
	});

	it("takes each edge's best match alone where an installation holds several versions", async () => {
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), catalog);

		expect
			.soft(names(resolution.packages))
			.toEqual(["a@1.0.0", "app@1.0.0", "b@1.0.0", "lib@1.1.0", "lib@2.0.0"]);
	});

	it("fails naming each required edge and its best match when no version satisfies them", async () => {
		const split: Catalog = {
			...catalog,
			a: { "1.0.0": { dependencies: { lib: "^2.0.0" } } },
		};

		await expect(
			run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), split),
		).rejects.toThrow(
			new VersionConflictError("lib", "here", [
				{ from: "a@1.0.0", asks: "lib@^2.0.0", best: "2.0.0" },
				{ from: "b@1.0.0", asks: "lib@^1.0.0", best: "1.1.0" },
			]),
		);
	});

	it("warns about an optional edge the version satisfying the required ones leaves out", async () => {
		const optional: Catalog = {
			...catalog,
			a: { "1.0.0": { dependencies: { lib: "maybe:there@^2.0.0" } } },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), optional);

		expect
			.soft(names(resolution.packages))
			.toEqual(["a@1.0.0", "app@1.0.0", "b@1.0.0", "lib@1.1.0", "lib@2.0.0"]);
		expect
			.soft(
				resolution.packages.flatMap((pkg) =>
					pkg.name === "lib" ? [[pkg.version, pkg.reasons]] : [],
				),
			)
			.toEqual([
				["1.1.0", [{ _tag: "Edge", from: "b@1.0.0", label: "prod" }]],
				["2.0.0", [{ _tag: "Edge", from: "a@1.0.0", label: "prod" }]],
			]);
		expect
			.soft(resolution.warnings.map((warning) => warning.message))
			.toEqual([
				"No version of lib satisfies every dependency on it for here. The bundle holds none for lib@^2.0.0 from a@1.0.0.",
			]);
	});

	it("does not count what a version that lost to the shared one asks for", async () => {
		// `x` settles on 1.0.0, which both `app` and `w` accept, so `x` 1.1.0, `app`'s best match
		// alone, is never installed, and its demand on `z` disagrees with nothing pip meets.
		const retired: Catalog = {
			app: { "1.0.0": { dependencies: { x: "^1.0.0", w: "1.0.0", z: "~1.0.0" } } },
			w: { "1.0.0": { dependencies: { x: "!1.1.0" } } },
			x: { "1.0.0": {}, "1.1.0": { dependencies: { z: "^2.0.0" } } },
			z: { "1.0.0": {}, "2.0.0": {} },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), retired);

		expect
			.soft(names(resolution.packages))
			.toEqual(["app@1.0.0", "w@1.0.0", "x@1.0.0", "x@1.1.0", "z@1.0.0", "z@2.0.0"]);
		expect.soft(resolution.warnings).toEqual([]);
	});

	it.each([
		["p first", { p: "^1.0.0", q: "^1.0.0", w: "1.0.0", r: "^2.0.0" }],
		["q first", { q: "^1.0.0", w: "1.0.0", p: "^1.0.0", r: "^2.0.0" }],
	])(
		"does not count a demand whose package a later choice retires, with %s",
		async (_, dependencies) => {
			// `q` settles on 1.0.0, so `q` 1.1.0's `p ~1.0.0` never applies, `p` is installed at 1.1.0,
			// and `p` 1.0.0's `r ~1.0.0` disagrees with nothing pip meets.
			const retired: Catalog = {
				app: { "1.0.0": { dependencies } },
				w: { "1.0.0": { dependencies: { q: "!1.1.0" } } },
				q: { "1.0.0": {}, "1.1.0": { dependencies: { p: "~1.0.0" } } },
				p: { "1.0.0": { dependencies: { r: "~1.0.0" } }, "1.1.0": {} },
				r: { "1.0.0": {}, "2.0.0": {} },
			};
			const resolution = await run(
				resolve([parseSpec("app@1.0.0")], inOne(["here"])),
				retired,
			);

			expect
				.soft(names(resolution.packages))
				.toEqual([
					"app@1.0.0",
					"p@1.0.0",
					"p@1.1.0",
					"q@1.0.0",
					"q@1.1.0",
					"r@1.0.0",
					"r@2.0.0",
					"w@1.0.0",
				]);
			expect.soft(resolution.warnings).toEqual([]);
		},
	);

	it.each([
		["alone", {}],
		["beside an unrelated package", { d: "1.0.0" }],
	])(
		"settles packages whose newest versions retire each other's demands, %s",
		async (_, extra) => {
			// `a` 1.1.0 and `b` 1.1.0 each refuse the other, so what the installation holds cycles,
			// and the answer must not depend on how many packages the walk holds.
			const cyclic: Catalog = {
				app: {
					"1.0.0": { dependencies: { a: "^1.0.0", b: "^1.0.0", c: "~1.0.0", ...extra } },
				},
				a: { "1.0.0": {}, "1.1.0": { dependencies: { b: "!1.1.0", c: "^2.0.0" } } },
				b: { "1.0.0": {}, "1.1.0": { dependencies: { a: "!1.1.0" } } },
				c: { "1.0.0": {}, "2.0.0": {} },
				d: { "1.0.0": {} },
			};
			const resolution = await run(
				resolve([parseSpec("app@1.0.0")], inOne(["here"])),
				cyclic,
			);

			expect(names(resolution.packages)).toEqual(
				expect.arrayContaining(["a@1.0.0", "b@1.1.0", "c@1.0.0"]),
			);
		},
	);

	it.each([
		["x first", { x: "^1.0.0", w: "1.0.0", b: "1.0.0", z: "!1.1.0" }],
		["b first", { b: "1.0.0", x: "^1.0.0", w: "1.0.0", z: "!1.1.0" }],
	])(
		"counts every edge that asks for a pair, though it is fetched once, with %s",
		async (_, dependencies) => {
			// `x` 1.1.0's `z ^1` retires once `x` settles on 1.0.0, and `b`'s identical `z ^1`
			// must still count, so `z` gets 1.0.0, the version `!1.1.0` and `^1` share.
			const twice: Catalog = {
				app: { "1.0.0": { dependencies } },
				w: { "1.0.0": { dependencies: { x: "!1.1.0" } } },
				x: { "1.0.0": {}, "1.1.0": { dependencies: { z: "^1.0.0" } } },
				b: { "1.0.0": { dependencies: { z: "^1.0.0" } } },
				z: { "1.0.0": {}, "1.1.0": {}, "2.0.0": {} },
			};
			const resolution = await run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), twice);

			expect(names(resolution.packages)).toContain("z@1.0.0");
		},
	);

	it("fails on a required conflict though an optional edge asked for the same pair first", async () => {
		const hidden: Catalog = {
			app: { "1.0.0": { dependencies: { a: "1.0.0", b: "1.0.0", z: "^1.0.0" } } },
			a: { "1.0.0": { dependencies: { z: "maybe:there@^2.0.0" } } },
			b: { "1.0.0": { dependencies: { z: "^2.0.0" } } },
			z: { "1.0.0": {}, "2.0.0": {} },
		};

		await expect(
			run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), hidden),
		).rejects.toThrow(VersionConflictError);
	});

	it("does not fail on what a version that lost asks for and no version satisfies there", async () => {
		const deferred: Catalog = {
			app: { "1.0.0": { dependencies: { x: "^1.0.0", w: "1.0.0", z: "~1.0.0" } } },
			w: { "1.0.0": { dependencies: { x: "!1.1.0" } } },
			x: { "1.0.0": {}, "1.1.0": { dependencies: { z: "^2.0.0" } } },
			z: { "1.0.0": {}, "2.0.0": { environments: ["elsewhere"] } },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), deferred);

		expect
			.soft(names(resolution.packages))
			.toEqual(expect.arrayContaining(["x@1.0.0", "z@1.0.0"]));
		expect.soft(resolution.warnings).toEqual([]);
	});

	it.each([
		["is not published", "absent@1.0.0"],
		["has no version that satisfies it", "z@^2.0.0"],
	])(
		"warns about a dependency reached through an optional edge that %s",
		async (_, dependency) => {
			const [name = "", range = ""] = dependency.split("@");
			const platform: Catalog = {
				app: { "1.0.0": { dependencies: { win: "maybe:windows@1.0.0" } } },
				win: { "1.0.0": { dependencies: { [name]: range } } },
				z: { "1.0.0": {}, "2.0.0": { environments: ["elsewhere"] } },
			};
			const resolution = await run(
				resolve([parseSpec("app@1.0.0")], inOne(["here"])),
				platform,
			);

			expect
				.soft(names(resolution.packages))
				.toEqual(expect.arrayContaining(["app@1.0.0", "win@1.0.0"]));
			expect
				.soft(resolution.warnings.map((warning) => warning.message))
				.toEqual([
					expect.stringMatching(new RegExp(`^${name} may not be installable for here: `)),
				]);
		},
	);

	it("still fails on what an installed version asks for and no version satisfies there", async () => {
		const missing: Catalog = {
			app: { "1.0.0": { dependencies: { x: "^1.0.0" } } },
			x: { "1.0.0": { dependencies: { z: "^2.0.0" } } },
			z: { "1.0.0": {}, "2.0.0": { environments: ["elsewhere"] } },
		};

		await expect(
			run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), missing),
		).rejects.toThrow('No published version of z satisfies "^2.0.0" for here.');
	});

	it("warns, and does not fail, where only optional edges lead to the disagreeing demands", async () => {
		// `win` and `linux` apply only elsewhere, so their demands on `shared` never meet here.
		const platforms: Catalog = {
			app: {
				"1.0.0": {
					dependencies: { win: "maybe:windows@1.0.0", linux: "maybe:linux@1.0.0" },
				},
			},
			win: { "1.0.0": { dependencies: { shared: "~1.0.0" } } },
			linux: { "1.0.0": { dependencies: { shared: "^2.0.0" } } },
			shared: { "1.0.0": {}, "2.0.0": {} },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), platforms);

		expect
			.soft(names(resolution.packages))
			.toEqual(expect.arrayContaining(["shared@1.0.0", "shared@2.0.0"]));
		expect
			.soft(resolution.warnings.map((warning) => warning.message))
			.toEqual([expect.stringMatching(/^No version of shared satisfies every dependency/)]);
	});

	it("does not fail where what the installation holds cycles, though each answer it reaches conflicts", async () => {
		// a 1.0.0, b 1.1.0, c 1.0.0 and d 1.0.0 install, an answer the passes do not reach.
		const asymmetric: Catalog = {
			app: {
				"1.0.0": {
					dependencies: { a: "^1.0.0", b: "^1.0.0", c: "~1.0.0", d: "~1.0.0" },
				},
			},
			a: { "1.0.0": {}, "1.1.0": { dependencies: { b: "!1.1.0", c: "^2.0.0" } } },
			b: {
				"1.0.0": { dependencies: { d: "^2.0.0" } },
				"1.1.0": { dependencies: { a: "!1.1.0" } },
			},
			c: { "1.0.0": {}, "2.0.0": {} },
			d: { "1.0.0": {}, "2.0.0": {} },
		};
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inOne(["here"])),
			asymmetric,
		);

		expect(names(resolution.packages)).toEqual(
			expect.arrayContaining(["a@1.0.0", "b@1.1.0", "c@1.0.0", "d@1.0.0"]),
		);
	});

	it("adds the shared version each answer of a cycle needs, though another answer needs none", async () => {
		// With both newest of a and b held, x's demands share only 1.0.0, which brings `only`.
		const cyclic: Catalog = {
			app: { "1.0.0": { dependencies: { a: "^1.0.0", b: "^1.0.0", c: "~1.0.0", x: "*" } } },
			a: {
				"1.0.0": {},
				"1.1.0": { dependencies: { b: "!1.1.0", c: "^2.0.0", x: "!1.1.0" } },
			},
			b: { "1.0.0": {}, "1.1.0": { dependencies: { a: "!1.1.0", x: "^1.0.0" } } },
			c: { "1.0.0": {}, "2.0.0": {} },
			x: { "1.0.0": { dependencies: { only: "1.0.0" } }, "1.1.0": {}, "2.0.0": {} },
			only: { "1.0.0": {} },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), cyclic);

		expect(names(resolution.packages)).toEqual(
			expect.arrayContaining(["x@1.0.0", "only@1.0.0"]),
		);
	});

	it("does not count what a package asks for with an extra once no counting edge asks for the extra", async () => {
		const extras: Catalog = {
			app: {
				"1.0.0": { dependencies: { y: "^1.0.0", w: "1.0.0", x: "^1.0.0", z: "~1.0.0" } },
			},
			w: { "1.0.0": { dependencies: { y: "!1.1.0" } } },
			y: { "1.0.0": {}, "1.1.0": { dependencies: { x: "with:feat@^1.0.0" } } },
			x: { "1.0.0": { dependencies: { z: "only:feat@^2.0.0" } } },
			z: { "1.0.0": {}, "2.0.0": {} },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), extras);

		expect.soft(names(resolution.packages)).toEqual(expect.arrayContaining(["z@1.0.0"]));
		expect.soft(resolution.warnings).toEqual([]);
	});

	it("does not count what a cycle no root reaches any more asks for", async () => {
		const orphaned: Catalog = {
			app: { "1.0.0": { dependencies: { x: "^1.0.0", w: "1.0.0", z: "~1.0.0" } } },
			w: { "1.0.0": { dependencies: { x: "!1.1.0" } } },
			x: { "1.0.0": {}, "1.1.0": { dependencies: { a: "^1.0.0" } } },
			a: { "1.0.0": { dependencies: { b: "^1.0.0", z: "^2.0.0" } } },
			b: { "1.0.0": { dependencies: { a: "~1.0.0" } } },
			z: { "1.0.0": {}, "2.0.0": {} },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], inOne(["here"])), orphaned);

		expect.soft(names(resolution.packages)).toEqual(expect.arrayContaining(["z@1.0.0"]));
		expect.soft(resolution.warnings).toEqual([]);
	});

	it("leaves out an environment with a conflict when the root resolves in another", async () => {
		const split: Catalog = {
			...catalog,
			a: { "1.0.0": { dependencies: { lib: "in:there@^2.0.0" } } },
			b: { "1.0.0": { dependencies: { lib: "in:there@^1.0.0" } } },
		};
		const resolution = await run(
			resolve([parseSpec("app@1.0.0")], inOne(["here", "there"])),
			split,
		);

		expect.soft(names(resolution.packages)).toEqual(["a@1.0.0", "app@1.0.0", "b@1.0.0"]);
		expect
			.soft(resolution.warnings.map((warning) => warning.message))
			.toEqual([
				expect.stringMatching(/^app@1\.0\.0 is not bundled for there: No version of lib/),
			]);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolve — dependencies published per file", () => {
	/** Resolves `specs` against `catalog`, with the registry's call log. */
	const resolveLogged = (
		specs: ReadonlyArray<string>,
		catalog: Catalog,
		options?: FakeRegistryOptions,
	) => {
		const { service, log } = makeFakeRegistry(catalog, options);
		return Effect.runPromise(
			resolve(specs.map(parseSpec), opts()).pipe(
				Effect.map((resolution) => ({ resolution, log })),
				Effect.provide(Layer.mergeAll(layerServing(service), Progress.layerSilent)),
			),
		);
	};

	it("follows the edges a file declares, where the packument lists none", async () => {
		const { resolution, log } = await resolveLogged(["app@1.0.0"], {
			app: { "1.0.0": { perFile: true, dependencies: { lib: "1.0.0" } } },
			lib: { "1.0.0": {} },
		});

		expect.soft(names(resolution.packages)).toEqual(["app@1.0.0", "lib@1.0.0"]);
		expect
			.soft(defined(resolution.packages[0]).manifest.edges.map((edge) => edge.name))
			.toEqual(["lib"]);
		expect.soft(log.metadata).toEqual(["app-1.0.0.tgz", "lib-1.0.0.tgz"]);
	});

	it("asks the next file when one cannot say", async () => {
		const { resolution, log } = await resolveLogged(["app@1.0.0"], {
			app: {
				"1.0.0": {
					perFile: true,
					dependencies: { lib: "1.0.0" },
					files: [
						{ filename: "app.src", unreadable: "needs a build" },
						{ filename: "app.bin" },
					],
				},
			},
			lib: { "1.0.0": {} },
		});

		expect.soft(names(resolution.packages)).toEqual(["app@1.0.0", "lib@1.0.0"]);
		expect.soft(log.metadata).toEqual(["app.src", "app.bin", "lib-1.0.0.tgz"]);
		expect.soft(resolution.warnings).toEqual([]);
	});

	it("walks a version no file describes with no edges, naming each file and why", async () => {
		const { resolution } = await resolveLogged(["app@1.0.0"], {
			app: {
				"1.0.0": {
					perFile: true,
					dependencies: { lib: "1.0.0" },
					files: [
						{ filename: "app.src", unreadable: "needs a build" },
						{ filename: "app.zip", unreadable: "no reader" },
					],
				},
			},
			lib: { "1.0.0": {} },
		});

		expect.soft(names(resolution.packages)).toEqual(["app@1.0.0"]);
		expect.soft(resolution.warnings).toEqual([
			{
				from: "app@1.0.0",
				message:
					"The dependencies of app@1.0.0 could not be read, so none of them were bundled " +
					"(app.src: needs a build; app.zip: no reader). Add them as specs if the offline " +
					"install needs them.",
			},
		]);
	});

	it("asks for a file once, across roots and within one wave", async () => {
		const { resolution, log } = await resolveLogged(["app@1.0.0", "other@1.0.0"], {
			app: { "1.0.0": { perFile: true, dependencies: { left: "1.0.0", right: "1.0.0" } } },
			other: { "1.0.0": { perFile: true, dependencies: { shared: "1.0.0" } } },
			left: { "1.0.0": { perFile: true, dependencies: { shared: "^1.0.0" } } },
			right: { "1.0.0": { perFile: true, dependencies: { shared: "1.0.0" } } },
			shared: { "1.0.0": { perFile: true } },
		});

		expect.soft(names(resolution.packages)).toContain("shared@1.0.0");
		expect.soft(log.metadata.filter((file) => file === "shared-1.0.0.tgz")).toHaveLength(1);
	});

	it("asks about each manifest's file even when two list one URL", async () => {
		const tarball = "https://files.example/shared.tgz";
		const { resolution } = await resolveLogged(["a@1.0.0", "b@1.0.0"], {
			a: { "1.0.0": { perFile: true, tarball, dependencies: { x: "1.0.0" } } },
			b: { "1.0.0": { perFile: true, tarball, dependencies: { y: "1.0.0" } } },
			x: { "1.0.0": {} },
			y: { "1.0.0": {} },
		});

		expect(names(resolution.packages)).toEqual(expect.arrayContaining(["x@1.0.0", "y@1.0.0"]));
	});

	it("fails the run when a required package's file cannot be asked about", async () => {
		await expect(
			resolveLogged(
				["app@1.0.0"],
				{ app: { "1.0.0": { perFile: true } } },
				{ metadataFailTimes: { "app-1.0.0.tgz": 1 } },
			),
		).rejects.toThrow(RegistryUnreachableError);
	});

	it("asks about a file again after asking failed", async () => {
		const { resolution, log } = await resolveLogged(
			["app@1.0.0"],
			{
				app: {
					"1.0.0": {
						perFile: true,
						dependencies: { mid: "1.0.0" },
						optionalDependencies: { flaky: "1.0.0" },
					},
				},
				mid: { "1.0.0": { perFile: true, dependencies: { flaky: "^1.0.0" } } },
				flaky: { "1.0.0": { perFile: true } },
			},
			{ metadataFailTimes: { "flaky-1.0.0.tgz": 1 } },
		);

		expect.soft(names(resolution.packages)).toContain("flaky@1.0.0");
		expect.soft(log.metadata.filter((file) => file === "flaky-1.0.0.tgz")).toHaveLength(2);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolve — reporting", () => {
	it("surfaces a deprecation as a warning", async () => {
		const catalog: Catalog = { old: { "1.0.0": { deprecated: "use new-thing instead" } } };
		const resolution = await run(resolve([parseSpec("old@1.0.0")], opts()), catalog);
		expect(defined(resolution.warnings[0]).message).toContain("use new-thing instead");
	});

	it("fails clearly on an unknown package", async () => {
		await expect(run(resolve([parseSpec("nope")], opts()), {})).rejects.toThrow(
			PackageNotFoundError,
		);
	});

	it("emits progress events", async () => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { lib: "1.0.0" } } },
			lib: { "1.0.0": {} },
		};
		const events = await Effect.runPromise(
			Effect.gen(function* () {
				const collector = yield* Progress.makeCollector;
				yield* resolve([parseSpec("app@1.0.0")], opts()).pipe(
					Effect.provide(Layer.mergeAll(layerFakeRegistry(catalog), collector.layer)),
				);
				return yield* collector.events;
			}),
		);
		expect(events.filter((e) => e._tag === "PackageResolved")).toHaveLength(2);
		expect(events.some((e) => e._tag === "PhaseStarted" && e.phase === "resolve")).toBe(true);
		expect(events.some((e) => e._tag === "PhaseCompleted" && e.phase === "resolve")).toBe(true);
	});
});
