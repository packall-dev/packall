/**
 * Resolver tests.
 *
 * These are the highest-value tests in the repo: everything about whether a
 * bundle actually installs offline comes down to whether this walk found the
 * right set of packages.
 */

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";

import { makeEcosystems, parseSpec as parseRouted } from "../src/ecosystem/ecosystems.js";
import {
	NoMatchingVersionsError,
	PackageNotFoundError,
	VersionNotFoundError,
} from "../src/errors.js";
import { defaultResolveOptions, type ResolveOptions } from "../src/options.js";
import { platformTargets } from "../src/platform.js";
import * as Progress from "../src/progress.js";
import type { PackageManifest } from "../src/registry.js";
import { Registry } from "../src/registry.js";
import { keyOf, resolve, selectVersions } from "../src/resolve.js";
import { defined } from "./defined.js";
import { FakeEcosystem, fakeEcosystems, parseSpec } from "./fake-ecosystem.js";
import { layerFakeRegistry, makeFakeRegistry, type Catalog } from "./fake-registry.js";

const run = <A, E>(
	effect: Effect.Effect<A, E, Registry | Progress.Progress>,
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

describe("selectVersions", () => {
	const packument = {
		name: "react",
		distTags: { latest: "18.2.0", next: "19.0.0-rc.1" },
		versions: {
			"17.0.2": manifest("react", "17.0.2"),
			"18.0.0": manifest("react", "18.0.0"),
			"18.1.0": manifest("react", "18.1.0"),
			"18.2.0": manifest("react", "18.2.0"),
			"19.0.0-rc.1": manifest("react", "19.0.0-rc.1"),
		},
	};

	const base = { all: false, includePrerelease: false };

	it("returns an exact version", () => {
		expect(selectVersions(packument, { _tag: "Exact", version: "18.0.0" }, base)).toEqual([
			"18.0.0",
		]);
	});

	it("resolves a dist-tag", () => {
		expect(selectVersions(packument, { _tag: "Tag", tag: "latest" }, base)).toEqual(["18.2.0"]);
		expect(selectVersions(packument, { _tag: "Tag", tag: "next" }, base)).toEqual([
			"19.0.0-rc.1",
		]);
	});

	it("picks the best match for a range", () => {
		expect(selectVersions(packument, { _tag: "Range", range: "^18.0.0" }, base)).toEqual([
			"18.2.0",
		]);
	});

	// The headline feature: bundling a whole range in one go.
	it("expands a range to every matching version when asked", () => {
		expect(
			selectVersions(packument, { _tag: "Range", range: "^18.0.0" }, { ...base, all: true }),
		).toEqual(["18.2.0", "18.1.0", "18.0.0"]);
	});

	it("caps expansion at maxVersions, newest first", () => {
		expect(
			selectVersions(
				packument,
				{ _tag: "Range", range: "^18.0.0" },
				{ ...base, all: true, maxVersions: 2 },
			),
		).toEqual(["18.2.0", "18.1.0"]);
	});

	it("excludes prereleases by default and includes them on request", () => {
		expect(selectVersions(packument, { _tag: "Range", range: ">=18" }, base)).toEqual([
			"18.2.0",
		]);
		expect(
			selectVersions(
				packument,
				{ _tag: "Range", range: ">=18" },
				{ ...base, includePrerelease: true },
			),
		).toEqual(["19.0.0-rc.1"]);
	});

	it("reports the versions that do exist when one does not", () => {
		const missing = () => selectVersions(packument, { _tag: "Exact", version: "99.0.0" }, base);
		expect(missing).toThrow(VersionNotFoundError);
		expect(missing).toThrow("18.2.0");
	});

	it("fails on an unknown range or tag", () => {
		expect(() => selectVersions(packument, { _tag: "Range", range: "^99" }, base)).toThrow(
			NoMatchingVersionsError,
		);
		expect(() => selectVersions(packument, { _tag: "Tag", tag: "canary" }, base)).toThrow(
			NoMatchingVersionsError,
		);
	});
});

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
		expect(util.reasons).toEqual([{ _tag: "Edge", from: "lib@1.2.0", kind: "prod" }]);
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
		// Both roots still see it in their own closure, which is what per-spec
		// layout depends on.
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
				Effect.provide(
					Layer.mergeAll(Layer.succeed(Registry)(service), Progress.layerSilent),
				),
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
				Effect.provide(
					Layer.mergeAll(Layer.succeed(Registry)(service), Progress.layerSilent),
				),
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
		expect(reasonsOf("fake")).toEqual([{ _tag: "Edge", from: "app@1.0.0", kind: "prod" }]);
		expect(reasonsOf("other")).toEqual([
			{ _tag: "Edge", from: "other:app@1.0.0", kind: "prod" },
		]);
	});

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
	// The scenario this whole default exists for: esbuild-style per-platform
	// binaries. Bundling on one machine must not silently omit the binary the
	// target machine needs.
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
		"bin-linux-x64": { "1.0.0": { os: ["linux"], cpu: ["x64"] } },
		"bin-darwin-arm64": { "1.0.0": { os: ["darwin"], cpu: ["arm64"] } },
		"bin-win32-x64": { "1.0.0": { os: ["win32"], cpu: ["x64"] } },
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
				opts({
					scope: {
						optional: true,
						peer: true,
						platforms: platformTargets([{ os: "linux", cpu: "x64" }]),
					},
				}),
			),
			catalog,
		);
		expect(names(resolution.packages)).toEqual(["bin-linux-x64@1.0.0", "bundler@1.0.0"]);
	});

	it("skips optional dependencies entirely with --no-optional", async () => {
		const resolution = await run(
			resolve(
				[parseSpec("bundler@1.0.0")],
				opts({ scope: { optional: false, peer: true, platforms: { _tag: "All" } } }),
			),
			catalog,
		);
		expect(names(resolution.packages)).toEqual(["bundler@1.0.0"]);
	});

	// npm tolerates an optional dependency that cannot be installed. A bundler
	// that hard-failed here would be unusable against real packages.
	it("warns and continues when an optional dependency is missing", async () => {
		const broken: Catalog = {
			app: { "1.0.0": { optionalDependencies: { ghost: "1.0.0" } } },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), broken);
		expect(names(resolution.packages)).toEqual(["app@1.0.0"]);
		expect(resolution.warnings.some((w) => w.message.includes("ghost"))).toBe(true);
	});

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
		plugin: {
			"1.0.0": {
				peerDependencies: { host: "^1.0.0", "optional-host": "^1.0.0" },
				peerDependenciesMeta: { "optional-host": { optional: true } },
			},
		},
		host: { "1.0.0": {} },
		"optional-host": { "1.0.0": {} },
	};

	it("follows non-optional peers and skips optional ones", async () => {
		const resolution = await run(resolve([parseSpec("plugin@1.0.0")], opts()), catalog);
		expect(names(resolution.packages)).toEqual(["host@1.0.0", "plugin@1.0.0"]);
	});

	it("skips all peers with --no-peer", async () => {
		const resolution = await run(
			resolve(
				[parseSpec("plugin@1.0.0")],
				opts({ scope: { optional: true, peer: false, platforms: { _tag: "All" } } }),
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

	it("follows npm: aliases to the real package", async () => {
		const catalog: Catalog = {
			app: { "1.0.0": { dependencies: { lodash4: "npm:lodash@^4.0.0" } } },
			lodash: { "4.17.21": {} },
		};
		const resolution = await run(resolve([parseSpec("app@1.0.0")], opts()), catalog);
		expect(names(resolution.packages)).toEqual(["app@1.0.0", "lodash@4.17.21"]);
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

/* -------------------------------------------------------------------------- */

function manifest(name: string, version: string): PackageManifest {
	return {
		name,
		version,
		dists: [
			{
				tarball: `https://fake.registry.test/${name}/-/${name}-${version}.tgz`,
				filename: `${name}-${version}.tgz`,
			},
		],
	};
}
