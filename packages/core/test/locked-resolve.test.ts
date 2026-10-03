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

import { LockfileIncompleteError, LockfileOutOfDateError } from "../src/errors.js";
import { resolveLocked, type LockedResolveOptions } from "../src/locked-resolve.js";
import { parseLockfile } from "../src/lockfile/parse.js";
import { defaultResolveOptions } from "../src/options.js";
import { platformTargets } from "../src/platform.js";
import * as Progress from "../src/progress.js";
import { Registry } from "../src/registry.js";
import { fakeEcosystems, parseSpec } from "./fake-ecosystem.js";
import { layerFakeRegistry, makeFakeRegistry, type Catalog } from "./fake-registry.js";

const run = <A, E>(
	effect: Effect.Effect<A, E, Registry | Progress.Progress>,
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
	includeDev: true,
	...overrides,
});

const names = (packages: ReadonlyArray<{ name: string; version: string }>): Array<string> =>
	packages.map((pkg) => `${pkg.name}@${pkg.version}`).toSorted();

const lock = (packages: Record<string, unknown>): string =>
	JSON.stringify({ lockfileVersion: 3, packages });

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

	const pinned = parseLockfile(
		"package-lock.json",
		lock({
			"": { dependencies: { alpha: "^1.0.0" }, devDependencies: { tool: "^2.0.0" } },
			"node_modules/alpha": {
				version: "1.2.3",
				resolved: "https://r/alpha.tgz",
				dependencies: { tslib: "^2" },
			},
			"node_modules/tslib": { version: "2.6.0", resolved: "https://r/tslib.tgz" },
			"node_modules/tool": { version: "2.0.0", resolved: "https://r/tool.tgz", dev: true },
		}),
	);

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
		expect(tslib?.reasons).toEqual([{ _tag: "Edge", from: "alpha@1.2.3", kind: "prod" }]);
		const alpha = resolution.packages.find((pkg) => pkg.name === "alpha");
		expect(alpha?.reasons).toEqual([{ _tag: "Root", spec: "alpha@1.2.3" }]);
	});

	it("drops dev roots under --prod", async () => {
		const resolution = await run(resolveLocked(pinned, opts({ includeDev: false })), catalog);
		expect(names(resolution.packages)).toEqual(["alpha@1.2.3", "tslib@2.6.0"]);
	});

	it("fetches one packument per name, not per version", async () => {
		const { service, log } = makeFakeRegistry(catalog);
		await Effect.runPromise(
			resolveLocked(pinned, opts()).pipe(
				Effect.provide(
					Layer.mergeAll(Layer.succeed(Registry)(service), Progress.layerSilent),
				),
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
				{ _tag: "Edge", from: "alpha@1.2.3", kind: "prod" },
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
});

/* -------------------------------------------------------------------------- */

describe("resolveLocked — optional and platform narrowing", () => {
	const catalog: Catalog = {
		app: { "1.0.0": { optionalDependencies: { "bin-linux": "^1.0.0", "bin-win": "^1.0.0" } } },
		"bin-linux": { "1.0.0": { os: ["linux"], cpu: ["x64"] } },
		"bin-win": { "1.0.0": { os: ["win32"], cpu: ["x64"] } },
	};

	const pinned = parseLockfile(
		"package-lock.json",
		lock({
			"": { dependencies: { app: "^1.0.0" } },
			"node_modules/app": {
				version: "1.0.0",
				resolved: "https://r/app.tgz",
				optionalDependencies: { "bin-linux": "^1.0.0", "bin-win": "^1.0.0" },
			},
			"node_modules/bin-linux": { version: "1.0.0", resolved: "https://r/bl.tgz" },
			"node_modules/bin-win": { version: "1.0.0", resolved: "https://r/bw.tgz" },
		}),
	);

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
				opts({
					scope: {
						optional: true,
						peer: true,
						platforms: platformTargets([{ os: "linux" }]),
					},
				}),
			),
			catalog,
		);
		expect(names(resolution.packages)).toEqual(["app@1.0.0", "bin-linux@1.0.0"]);
		expect(resolution.warnings.map((w) => w.message).join("\n")).toContain("bin-win@1.0.0");
	});

	it("drops optional edges entirely under --no-optional", async () => {
		const resolution = await run(
			resolveLocked(
				pinned,
				opts({ scope: { optional: false, peer: true, platforms: { _tag: "All" } } }),
			),
			catalog,
		);
		expect(names(resolution.packages)).toEqual(["app@1.0.0"]);
	});
});

/* -------------------------------------------------------------------------- */

describe("resolveLocked — reporting rather than falling back", () => {
	const pinned = parseLockfile(
		"package-lock.json",
		lock({
			"": { dependencies: { alpha: "^1.0.0" } },
			"node_modules/alpha": { version: "1.2.3", resolved: "https://r/alpha.tgz" },
		}),
	);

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
		const two = parseLockfile(
			"package-lock.json",
			lock({
				"": { dependencies: { alpha: "^1.0.0", beta: "^1.0.0" } },
				"node_modules/alpha": { version: "1.2.3", resolved: "https://r/a.tgz" },
				"node_modules/beta": { version: "4.5.6", resolved: "https://r/b.tgz" },
			}),
		);
		const error = await run(resolveLocked(two, opts()).pipe(Effect.flip), {
			alpha: { "1.9.0": {} },
			beta: { "4.9.0": {} },
		});
		expect(error.message).toContain("alpha@1.2.3");
		expect(error.message).toContain("beta@4.5.6");
	});

	it("fails when a required dependency is not pinned at all", async () => {
		const partial = parseLockfile(
			"package-lock.json",
			lock({
				"": { dependencies: { alpha: "^1.0.0" } },
				"node_modules/alpha": {
					version: "1.2.3",
					resolved: "https://r/alpha.tgz",
					dependencies: { vanished: "^1.0.0" },
				},
			}),
		);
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
		const nested = parseLockfile(
			"package-lock.json",
			lock({
				"": { dependencies: { alpha: "^1.0.0" } },
				"node_modules/alpha": {
					version: "1.2.3",
					resolved: "https://r/alpha.tgz",
					dependencies: { shared: "^1.0.0" },
				},
				"node_modules/shared": { version: "1.0.0", resolved: "https://r/s.tgz" },
			}),
		);
		const resolution = await run(
			resolveLocked(nested, opts({ declared: ["alpha", "shared"] })),
			{ alpha: { "1.2.3": { dependencies: { shared: "^1.0.0" } } }, shared: { "1.0.0": {} } },
		);
		expect(names(resolution.packages)).toEqual(["alpha@1.2.3", "shared@1.0.0"]);
	});

	it("carries the parser's skip warnings through to the resolution", async () => {
		const linked = parseLockfile(
			"package-lock.json",
			lock({
				"": { dependencies: { alpha: "^1.0.0", sibling: "workspace:*" } },
				"node_modules/alpha": { version: "1.2.3", resolved: "https://r/alpha.tgz" },
				"node_modules/sibling": { resolved: "packages/sibling", link: true },
			}),
		);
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
