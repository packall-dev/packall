/**
 * Lockfile-pinned resolution tests.
 *
 * The property under test throughout is that the registry's *current* state
 * never changes the answer. Every catalog here deliberately publishes something
 * newer than the lockfile pins, because a resolver that quietly prefers it is
 * exactly the bug this path exists to prevent — and it is invisible in a test
 * whose catalog only contains the pinned versions.
 */

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vitest";

import { makeEcosystems } from "../src/ecosystem/ecosystems.js";
import { LockfileIncompleteError, LockfileOutOfDateError } from "../src/errors.js";
import { resolveLocked, type LockedResolveOptions } from "../src/locked-resolve.js";
import type { LockedEdge, LockedTree } from "../src/lockfile/types.js";
import { defaultResolveOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import type { Registries } from "../src/registry.js";
import type { Resolution } from "../src/resolve.js";
import { FakeEcosystem, fakeEcosystems, fakeEcosystemsWith, parseSpec } from "./fake-ecosystem.js";
import {
	layerFakeRegistry,
	layerServing,
	makeFakeRegistry,
	type Catalog,
} from "./fake-registry.js";
import { lockedTree } from "./locked-tree.js";

const run = <A, E>(
	effect: Effect.Effect<A, E, Registries | Progress.Progress>,
	catalog: Catalog,
): Promise<A> =>
	Effect.runPromise(
		effect.pipe(
			Effect.provide(Layer.mergeAll(layerFakeRegistry(catalog), Progress.layerSilent)),
		) as Effect.Effect<A, E, never>,
	);

const opts = (overrides: Partial<LockedResolveOptions> = {}): LockedResolveOptions => ({
	...defaultResolveOptions,
	ecosystems: fakeEcosystems,
	concurrency: 4,
	...overrides,
});

const names = (packages: ReadonlyArray<{ name: string; version: string }>): Array<string> =>
	packages.map((pkg) => `${pkg.name}@${pkg.version}`).toSorted();

/** `tree` with each edge and root to a package of `only` followed only in the environment named. */
const scoped = (tree: LockedTree, only: Readonly<Record<string, string>>): LockedTree => {
	const scope = <Edge extends LockedEdge>(edge: Edge): Edge => {
		const environment = only[edge.name];
		return environment === undefined
			? edge
			: { ...edge, requirement: `in:${environment}@${edge.version}` };
	};
	return {
		...tree,
		roots: tree.roots.map(scope),
		packages: new Map(
			[...tree.packages].map(([key, pkg]) => [
				key,
				{ ...pkg, dependencies: pkg.dependencies.map(scope) },
			]),
		),
	};
};

const environmentsOf = (resolution: Resolution) =>
	Object.fromEntries(resolution.packages.map((pkg) => [pkg.name, pkg.environments]));

/* -------------------------------------------------------------------------- */

describe("resolveLocked", () => {
	// tslib is published at 2.8.1, and alpha asks for `^2` — the range that would
	// pick it. The lockfile says 2.6.0, and that has to win.
	const catalog: Catalog = {
		alpha: {
			"1.2.3": { dependencies: { tslib: "^2" } },
			"1.9.0": { dependencies: { tslib: "^2" } },
		},
		tslib: { "2.6.0": {}, "2.8.1": {} },
		tool: { "2.0.0": {} },
	};

	const pinned = lockedTree({
		roots: [
			{ prod: "alpha@1.2.3", specifier: "^1.0.0" },
			{ dev: "tool@2.0.0", specifier: "^2.0.0" },
		],
		packages: { "alpha@1.2.3": ["tslib@2.6.0"], "tslib@2.6.0": [], "tool@2.0.0": [] },
	});

	it("bundles the pinned versions, not the newest matching ones", async () => {
		const resolution = await run(resolveLocked(pinned, opts()), catalog);
		expect(names(resolution.packages)).toEqual(["alpha@1.2.3", "tool@2.0.0", "tslib@2.6.0"]);
	});

	// The failure mode that makes a naive implementation wrong: feed the lockfile
	// in as exact root specs and let the ordinary walk expand `tslib@^2`, and the
	// bundle grows a second copy nobody installed.
	it("never adds a second copy by re-resolving a transitive range", async () => {
		const resolution = await run(resolveLocked(pinned, opts()), catalog);
		const tslib = resolution.packages.filter((pkg) => pkg.name === "tslib");
		expect(tslib.map((pkg) => pkg.version)).toEqual(["2.6.0"]);
	});

	it("gives each root its own closure, for per-spec layout", async () => {
		const resolution = await run(resolveLocked(pinned, opts()), catalog);
		const alpha = resolution.roots.find((root) => root.spec.name === "alpha");
		expect(alpha?.versions).toEqual(["1.2.3"]);
		expect([...(alpha?.closure ?? [])].toSorted()).toEqual([
			"fake:alpha@1.2.3",
			"fake:tslib@2.6.0",
		]);
	});

	it("records why each package is present", async () => {
		const resolution = await run(resolveLocked(pinned, opts()), catalog);
		const tslib = resolution.packages.find((pkg) => pkg.name === "tslib");
		expect(tslib?.reasons).toEqual([{ _tag: "Edge", from: "alpha@1.2.3", label: "prod" }]);
		const alpha = resolution.packages.find((pkg) => pkg.name === "alpha");
		expect(alpha?.reasons).toEqual([{ _tag: "Root", spec: "alpha@1.2.3" }]);
	});

	it("drops dev roots under --prod", async () => {
		const resolution = await run(
			resolveLocked(pinned, opts({ ecosystems: fakeEcosystemsWith({ skip: ["dev"] }) })),
			catalog,
		);
		expect(names(resolution.packages)).toEqual(["alpha@1.2.3", "tslib@2.6.0"]);
	});

	it("fetches one packument per name, not per version", async () => {
		const { service, log } = makeFakeRegistry(catalog);
		await Effect.runPromise(
			resolveLocked(pinned, opts()).pipe(
				Effect.provide(Layer.mergeAll(layerServing(service), Progress.layerSilent)),
			) as Effect.Effect<unknown, unknown, never>,
		);
		expect([...log.packuments].toSorted()).toEqual(["alpha", "tool", "tslib"]);
	});

	describe("with specs beside the lockfile", () => {
		const beside = (...specs: ReadonlyArray<string>) =>
			run(resolveLocked(pinned, opts({ specs: specs.map(parseSpec) })), catalog);

		it("holds the locked version and the one the spec resolves to", async () => {
			const resolution = await beside("alpha");
			expect
				.soft(names(resolution.packages))
				.toEqual([
					"alpha@1.2.3",
					"alpha@1.9.0",
					"tool@2.0.0",
					"tslib@2.6.0",
					"tslib@2.8.1",
				]);
			expect
				.soft(resolution.roots.map((root) => `${root.spec.name}@${root.versions.join()}`))
				.toEqual(["alpha@1.9.0", "alpha@1.2.3", "tool@2.0.0"]);
		});

		// The spec asks for the version the lockfile pins, and `tslib@^2` under it
		// is still a range: 2.8.1 for the spec, 2.6.0 for the file.
		it("pins the file's graph only, so a spec's dependencies resolve fresh", async () => {
			const resolution = await beside("alpha@1.2.3");
			const [spec, locked] = resolution.roots;
			expect.soft(spec?.closure).toEqual(["fake:alpha@1.2.3", "fake:tslib@2.8.1"]);
			expect.soft(locked?.closure).toEqual(["fake:alpha@1.2.3", "fake:tslib@2.6.0"]);
		});

		it("holds a package both graphs reach once, with the reasons from each", async () => {
			const resolution = await beside("alpha@1.2.3", "tslib@2.6.0");
			const tslib = resolution.packages.filter((pkg) => pkg.name === "tslib");
			expect
				.soft(names(resolution.packages.filter((pkg) => pkg.name === "alpha")))
				.toEqual(["alpha@1.2.3"]);
			expect.soft(names(tslib)).toEqual(["tslib@2.6.0", "tslib@2.8.1"]);
			expect.soft(tslib[0]?.reasons).toEqual([
				{ _tag: "Edge", from: "alpha@1.2.3", label: "prod" },
				{ _tag: "Root", spec: "tslib@2.6.0" },
			]);
		});

		it("resolves both graphs in one phase, counted together", async () => {
			const events = await Effect.runPromise(
				Effect.gen(function* () {
					const collector = yield* Progress.makeCollector;
					yield* resolveLocked(pinned, opts({ specs: [parseSpec("alpha")] })).pipe(
						Effect.provide(Layer.merge(layerFakeRegistry(catalog), collector.layer)),
					);
					return yield* collector.events;
				}),
			);
			expect(events.filter((event) => event._tag !== "PackageResolved")).toEqual([
				{ _tag: "PhaseStarted", phase: "resolve", total: 3 },
				{ _tag: "PhaseCompleted", phase: "resolve" },
			]);
		});
	});

	it("labels each pinned package as the default ecosystem prints it", async () => {
		const ecosystems = makeEcosystems(new FakeEcosystem("pinned", { separator: "==" }));
		const events = await Effect.runPromise(
			Effect.gen(function* () {
				const collector = yield* Progress.makeCollector;
				yield* resolveLocked(pinned, opts({ ecosystems })).pipe(
					Effect.provide(Layer.merge(layerFakeRegistry(catalog), collector.layer)),
				);
				return yield* collector.events;
			}),
		);

		expect(
			events
				.flatMap((event) => (event._tag === "PackageResolved" ? [event] : []))
				.map(({ ecosystem, name, version, label }) => ({ ecosystem, name, version, label }))
				.toSorted((a, b) => a.name.localeCompare(b.name)),
		).toEqual([
			{ ecosystem: "pinned", name: "alpha", version: "1.2.3", label: "alpha==1.2.3" },
			{ ecosystem: "pinned", name: "tool", version: "2.0.0", label: "tool==2.0.0" },
			{ ecosystem: "pinned", name: "tslib", version: "2.6.0", label: "tslib==2.6.0" },
		]);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolveLocked — optional and platform narrowing", () => {
	const catalog: Catalog = {
		app: { "1.0.0": { optionalDependencies: { "bin-linux": "^1.0.0", "bin-win": "^1.0.0" } } },
		"bin-linux": { "1.0.0": { platforms: ["linux-x64"] } },
		"bin-win": { "1.0.0": { platforms: ["win32-x64"] } },
	};

	const pinned = lockedTree({
		roots: [{ prod: "app@1.0.0", specifier: "^1.0.0" }],
		packages: {
			"app@1.0.0": [{ optional: "bin-linux@1.0.0" }, { optional: "bin-win@1.0.0" }],
			"bin-linux@1.0.0": [],
			"bin-win@1.0.0": [],
		},
	});

	// The default that makes a bundle installable on a machine other than the one
	// that built it.
	it("keeps every platform's binding by default", async () => {
		const resolution = await run(resolveLocked(pinned, opts()), catalog);
		expect(names(resolution.packages)).toEqual([
			"app@1.0.0",
			"bin-linux@1.0.0",
			"bin-win@1.0.0",
		]);
	});

	it("narrows optional bindings to the selected platforms", async () => {
		const resolution = await run(
			resolveLocked(
				pinned,
				opts({ ecosystems: fakeEcosystemsWith({ platforms: ["linux-x64"] }) }),
			),
			catalog,
		);
		expect(names(resolution.packages)).toEqual(["app@1.0.0", "bin-linux@1.0.0"]);
		expect(resolution.warnings.map((w) => w.message).join("\n")).toContain("bin-win@1.0.0");
	});

	it("drops optional edges entirely under --no-optional", async () => {
		const resolution = await run(
			resolveLocked(pinned, opts({ ecosystems: fakeEcosystemsWith({ skip: ["optional"] }) })),
			catalog,
		);
		expect(names(resolution.packages)).toEqual(["app@1.0.0"]);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolveLocked — environments", () => {
	const catalog: Catalog = {
		app: { "1.0.0": {} },
		native: { "1.0.0": {} },
		shim: { "1.0.0": {} },
		lib: { "1.0.0": {} },
	};
	const tree = lockedTree({
		roots: [{ prod: "app@1.0.0", specifier: "^1.0.0" }],
		packages: {
			"app@1.0.0": ["native@1.0.0", "shim@1.0.0"],
			"native@1.0.0": [],
			"shim@1.0.0": ["lib@1.0.0"],
			"lib@1.0.0": [],
		},
	});
	// app's edge to shim holds only in legacy, as a marker would.
	const pinned = scoped(tree, { shim: "legacy" });
	const inEach = (environments: ReadonlyArray<string>) =>
		opts({ ecosystems: fakeEcosystemsWith({ environments }) });

	it("records the environments whose edges reach each package", async () => {
		const resolution = await run(resolveLocked(pinned, inEach(["current", "legacy"])), catalog);

		expect(environmentsOf(resolution)).toEqual({
			app: ["current", "legacy"],
			native: ["current", "legacy"],
			shim: ["legacy"],
			lib: ["legacy"],
		});
	});

	it("leaves out a package no one environment follows the edges to", async () => {
		// shim is reached only in current, and lib from it only in legacy.
		const resolution = await run(
			resolveLocked(
				scoped(tree, { shim: "current", lib: "legacy" }),
				inEach(["current", "legacy"]),
			),
			catalog,
		);

		expect
			.soft(names(resolution.packages))
			.toEqual(["app@1.0.0", "native@1.0.0", "shim@1.0.0"]);
		expect.soft(environmentsOf(resolution)).toEqual({
			app: ["current", "legacy"],
			native: ["current", "legacy"],
			shim: ["current"],
		});
	});

	it("adds to a package the lock pins only the environments a spec beside it settles on", async () => {
		const resolution = await run(
			resolveLocked(
				scoped(
					lockedTree({
						roots: [{ prod: "shim@1.0.0", specifier: "^1.0.0" }],
						packages: { "shim@1.0.0": [] },
					}),
					{ shim: "current" },
				),
				{
					...inEach(["current", "legacy", "other"]),
					specs: [parseSpec("app@1.0.0")],
				},
			),
			{
				...catalog,
				app: { "1.0.0": { dependencies: { native: "1.0.0", shim: "1.0.0" } } },
				// app settles on current and other.
				native: { "1.0.0": { unsuited: ["legacy"] } },
			},
		);

		expect(environmentsOf(resolution)).toMatchObject({ shim: ["current", "other"] });
	});

	it("records none where the ecosystem has one environment for all", async () => {
		const resolution = await run(resolveLocked(tree, opts()), catalog);

		expect(environmentsOf(resolution)).toEqual({
			app: undefined,
			native: undefined,
			shim: undefined,
			lib: undefined,
		});
	});
});

/* -------------------------------------------------------------------------- */

describe("resolveLocked — reporting rather than falling back", () => {
	const pinned = lockedTree({
		roots: [{ prod: "alpha@1.2.3", specifier: "^1.0.0" }],
		packages: { "alpha@1.2.3": [] },
	});

	// Silently taking 1.9.0 here is precisely the mismatch a lockfile is meant to
	// rule out, so this fails loudly instead.
	it("fails when the registry no longer serves a pinned version", async () => {
		const error = await run(resolveLocked(pinned, opts()).pipe(Effect.flip), {
			alpha: { "1.9.0": {} },
		});
		expect(error).toBeInstanceOf(LockfileOutOfDateError);
		expect(error.message).toContain("alpha@1.2.3");
		expect(error.message).toContain("1.9.0");
		expect(error.message).toContain("--lockfile off");
	});

	it("fails when the registry has never heard of a pinned package", async () => {
		const error = await run(resolveLocked(pinned, opts()).pipe(Effect.flip), {});
		expect(error).toBeInstanceOf(LockfileOutOfDateError);
		expect(error.message).toContain("package not found");
	});

	it("names every stale pin at once, not one per run", async () => {
		const two = lockedTree({
			roots: [
				{ prod: "alpha@1.2.3", specifier: "^1.0.0" },
				{ prod: "beta@4.5.6", specifier: "^1.0.0" },
			],
			packages: { "alpha@1.2.3": [], "beta@4.5.6": [] },
		});
		const error = await run(resolveLocked(two, opts()).pipe(Effect.flip), {
			alpha: { "1.9.0": {} },
			beta: { "4.9.0": {} },
		});
		expect(error.message).toContain("alpha@1.2.3");
		expect(error.message).toContain("beta@4.5.6");
	});

	it("fails when a required dependency is not pinned at all", async () => {
		const partial = lockedTree({
			roots: [{ prod: "alpha@1.2.3", specifier: "^1.0.0" }],
			packages: { "alpha@1.2.3": [] },
			incomplete: ["vanished (required by alpha@1.2.3)"],
		});
		const error = await run(resolveLocked(partial, opts()).pipe(Effect.flip), {
			alpha: { "1.2.3": {} },
		});
		expect(error).toBeInstanceOf(LockfileIncompleteError);
		expect(error.message).toContain("vanished");
		expect(error.message).toContain("npm install");
	});

	// The commonest real drift: a dependency added to package.json, install never
	// re-run. The bundle would otherwise come out quietly missing it.
	it("fails when the package.json declares something the lockfile does not pin", async () => {
		const error = await run(
			resolveLocked(pinned, opts({ declared: ["alpha", "added-yesterday"] })).pipe(
				Effect.flip,
			),
			{ alpha: { "1.2.3": {} } },
		);
		expect(error).toBeInstanceOf(LockfileIncompleteError);
		expect(error.message).toContain("added-yesterday");
		expect(error.message).not.toContain("alpha");
	});

	it("accepts a declared dependency that is pinned as a transitive", async () => {
		const nested = lockedTree({
			roots: [{ prod: "alpha@1.2.3", specifier: "^1.0.0" }],
			packages: { "alpha@1.2.3": ["shared@1.0.0"], "shared@1.0.0": [] },
		});
		const resolution = await run(
			resolveLocked(nested, opts({ declared: ["alpha", "shared"] })),
			{ alpha: { "1.2.3": { dependencies: { shared: "^1.0.0" } } }, shared: { "1.0.0": {} } },
		);
		expect(names(resolution.packages)).toEqual(["alpha@1.2.3", "shared@1.0.0"]);
	});

	it("carries the reader's skip warnings through to the resolution", async () => {
		const linked = lockedTree({
			roots: [{ prod: "alpha@1.2.3", specifier: "^1.0.0" }],
			packages: { "alpha@1.2.3": [] },
			warnings: [
				"skipped sibling@packages/sibling (workspace link) — not fetchable from a registry",
			],
		});
		const resolution = await run(resolveLocked(linked, opts()), { alpha: { "1.2.3": {} } });
		expect(resolution.warnings.map((w) => w.message).join("\n")).toContain("workspace link");
	});

	it("still reports a deprecated package", async () => {
		const resolution = await run(resolveLocked(pinned, opts()), {
			alpha: { "1.2.3": { deprecated: "use beta" } },
		});
		expect(resolution.warnings.map((w) => w.message).join("\n")).toContain(
			"deprecated: use beta",
		);
	});
});
