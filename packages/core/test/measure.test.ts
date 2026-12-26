import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";

import { plan, planLocked, planWithLocks } from "../src/bundle.js";
import type { Ecosystems } from "../src/ecosystem/ecosystems.js";
import { makeEcosystems, parseSpec as parseRouted } from "../src/ecosystem/ecosystems.js";
import { Phase } from "../src/enums/phase.js";
import { PlatformThresholdError } from "../src/errors.js";
import { planInventories } from "../src/inventory.js";
import { defaultBundleOptions } from "../src/options.js";
import type { PlatformFiles } from "../src/platform-files.js";
import type { ProgressEvent } from "../src/progress.js";
import * as Progress from "../src/progress.js";
import { FakeEcosystem, fakeEcosystems, fakeEcosystemsWith, parseSpec } from "./fake-ecosystem.js";
import type { Catalog, FakeRegistryOptions } from "./fake-registry.js";
import { layerServing, makeFakeRegistry } from "./fake-registry.js";
import { lockedTree } from "./locked-tree.js";

const MB = 1_000_000;

/** `app` reaches one binary per platform, and a dependency built for none. */
const catalog = (sizes: {
	readonly linux?: { readonly size?: number; readonly unpackedSize?: number };
	readonly darwin?: { readonly size?: number; readonly unpackedSize?: number };
	readonly win?: { readonly size?: number; readonly unpackedSize?: number };
}): Catalog => ({
	app: {
		"1.0.0": {
			dependencies: { util: "1.0.0" },
			optionalDependencies: {
				"bin-linux": "1.0.0",
				"bin-darwin": "1.0.0",
				"bin-win": "1.0.0",
			},
		},
	},
	util: { "1.0.0": { size: 900 * MB } },
	"bin-linux": { "1.0.0": { platforms: ["linux-x64"], ...sizes.linux } },
	"bin-darwin": { "1.0.0": { platforms: ["darwin-arm64"], ...sizes.darwin } },
	"bin-win": { "1.0.0": { platforms: ["win32-x64"], ...sizes.win } },
});

const planned = (
	sizes: Parameters<typeof catalog>[0],
	platformThreshold?: number,
	registryOptions: FakeRegistryOptions = {},
) => {
	const registry = makeFakeRegistry(catalog(sizes), registryOptions);
	return Effect.map(
		plan([parseSpec("app@1.0.0")], {
			...defaultBundleOptions,
			ecosystems: fakeEcosystems,
			outDir: "out",
			platformThreshold,
		}).pipe(Effect.provide(Layer.merge(layerServing(registry.service), Progress.layerSilent))),
		(resolution) => ({ resolution, log: registry.log }),
	);
};

const exact = { linux: { size: 100 * MB }, darwin: { size: 90 * MB }, win: { size: 80 * MB } };

describe("the size threshold", () => {
	it.effect(
		"keeps both registrations’ pins and applies the threshold to their combined files",
		() =>
			Effect.gen(function* () {
				const ecosystems = makeEcosystems(new FakeEcosystem("first"), [
					new FakeEcosystem("second"),
				]);
				const { service } = makeFakeRegistry({
					tool: {
						"1.0.0": { platforms: ["linux-x64"], size: 60 * MB },
						"2.0.0": { platforms: ["win32-x64"], size: 65 * MB },
					},
				});
				const locks = ["first", "second"].map((ecosystem, index) => {
					const pin = `tool@${index + 1}.0.0`;
					return {
						ecosystem,
						lockfile: lockedTree({
							roots: [{ prod: pin, specifier: "*" }],
							packages: { [pin]: [] },
						}),
					};
				});
				const events: ProgressEvent[] = [];
				const run = (platformThreshold: number) =>
					planWithLocks(locks, {
						...defaultBundleOptions,
						outDir: "out",
						ecosystems,
						platformThreshold,
					}).pipe(
						Effect.provide(
							Layer.merge(
								layerServing(service),
								Progress.layerCallback((event) => events.push(event)),
							),
						),
					);
				const resolution = yield* run(130);
				expect(
					events.flatMap((event) =>
						event._tag === "PackageResolved"
							? [[event.resolvedCount, event.label]]
							: [],
					),
				).toEqual([
					[1, "tool@1.0.0"],
					[2, "second:tool@2.0.0"],
				]);
				expect(resolution.platformFiles?.bytes).toBe(125 * MB);
				const inventories = planInventories(resolution, ecosystems);
				expect(
					inventories.map((group) => [
						group.registration,
						group.requests[0]?.targets[0]?.members,
					]),
				).toEqual([
					["first", ["first:tool@1.0.0"]],
					["second", ["second:tool@2.0.0"]],
				]);
				const error = yield* Effect.flip(run(100));
				expect(error).toBeInstanceOf(PlatformThresholdError);
			}),
	);

	it.effect("counts only the files built for a platform, each under its platform", () =>
		Effect.gen(function* () {
			const { resolution, log } = yield* planned(exact);
			const files = resolution.platformFiles;
			expect.soft(files?.files).toBe(3);
			expect.soft(files?.bytes).toBe(270 * MB);
			expect.soft(files?.exactBytes).toBe(270 * MB);
			expect.soft(files?.bounded).toEqual([]);
			expect.soft(files?.threshold).toBe(250);
			expect.soft(files?.thresholdGiven).toBe(false);
			expect.soft(files?.exceeded).toBe(true);
			expect.soft(files?.platforms).toEqual([
				{ platform: "darwin-arm64", bytes: 90 * MB, exact: true, complete: true },
				{ platform: "linux-x64", bytes: 100 * MB, exact: true, complete: true },
				{ platform: "win32-x64", bytes: 80 * MB, exact: true, complete: true },
			]);
			expect.soft(log.probed).toEqual([]);
		}),
	);

	it.effect("asks no size while the bounds stay under the threshold", () =>
		Effect.gen(function* () {
			const bounded = {
				linux: { unpackedSize: 50 * MB },
				darwin: { unpackedSize: 50 * MB },
				win: { unpackedSize: 50 * MB },
			};
			const { resolution, log } = yield* planned(bounded, undefined, { probedSizes: {} });
			expect.soft(resolution.platformFiles?.bytes).toBe(150 * MB);
			expect.soft(resolution.platformFiles?.exactBytes).toBe(0);
			expect.soft(resolution.platformFiles?.bounded).toEqual(["fake"]);
			expect.soft(resolution.platformFiles?.exceeded).toBe(false);
			expect.soft(log.probed).toEqual([]);
		}),
	);

	it.effect(
		"asks the registry once the bounds cross it, and keeps a bound it cannot replace",
		() =>
			Effect.gen(function* () {
				const bounded = {
					linux: { unpackedSize: 200 * MB },
					darwin: { unpackedSize: 200 * MB },
					win: { size: 10 * MB },
				};
				const { resolution, log } = yield* planned(bounded, undefined, {
					probedSizes: { "bin-linux-1.0.0.tgz": 70 * MB },
				});
				expect
					.soft(log.probed.toSorted())
					.toEqual(["bin-darwin-1.0.0.tgz", "bin-linux-1.0.0.tgz"]);
				expect.soft(resolution.platformFiles?.bytes).toBe(280 * MB);
				expect.soft(resolution.platformFiles?.exactBytes).toBe(80 * MB);
				expect.soft(resolution.platformFiles?.platforms).toContainEqual({
					platform: "darwin-arm64",
					bytes: 200 * MB,
					exact: false,
					complete: true,
				});
			}),
	);

	it.effect(
		"asks about a file with neither a size nor a bound, and counts it as nothing unanswered",
		() =>
			Effect.gen(function* () {
				const { resolution, log } = yield* planned({}, undefined, { probedSizes: {} });
				expect.soft(log.probed).toHaveLength(3);
				expect.soft(resolution.platformFiles?.unknown).toBe(3);
				expect.soft(resolution.platformFiles?.bytes).toBe(0);
			}),
	);

	it.effect("measures nothing at 0", () =>
		Effect.gen(function* () {
			const { resolution, log } = yield* planned({}, 0, { probedSizes: {} });
			expect.soft(resolution.platformFiles).toBeUndefined();
			expect.soft(log.probed).toEqual([]);
		}),
	);

	it.effect("refuses over a threshold the run gave, naming the platforms that fit alone", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(planned(exact, 95));
			expect(error).toBeInstanceOf(PlatformThresholdError);
			expect(error.message).toBe(
				"the bundle would hold 270 MB of platform-specific files for 3 platforms, over the 95 MB " +
					"that --platform-threshold allows. Each of these fits alone: darwin-arm64 (90 MB), " +
					"win32-x64 (80 MB). Narrow it with --platform, or raise --platform-threshold.",
			);
		}),
	);

	it.effect("names the smallest platform when none fits, and the narrowings it is given", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(planned(exact, 50));
			expect(error).toBeInstanceOf(PlatformThresholdError);
			if (!(error instanceof PlatformThresholdError)) return;
			expect(error.withNarrowings(["name fewer interpreters with --python"]).message).toBe(
				"the bundle would hold 270 MB of platform-specific files for 3 platforms, over the 50 MB " +
					"that --platform-threshold allows. No single platform fits; the smallest, win32-x64, " +
					"would hold 80 MB. Narrow it with --platform, name fewer interpreters with --python, " +
					"or raise --platform-threshold.",
			);
		}),
	);

	it.effect("does not refuse when only upper bounds cross the threshold", () =>
		Effect.gen(function* () {
			const bounded = {
				linux: { unpackedSize: 200 * MB },
				darwin: { size: 10 * MB },
				win: { size: 10 * MB },
			};
			const { resolution } = yield* planned(bounded, 100, { probedSizes: {} });
			expect.soft(resolution.platformFiles?.exceeded).toBe(true);
			expect.soft(resolution.platformFiles?.thresholdGiven).toBe(true);
			expect.soft(resolution.platformFiles?.exactBytes).toBe(20 * MB);
		}),
	);
});

describe("a platform's share of the files", () => {
	it.effect(
		"counts an architecture left out as any, and a libc only where the platform leaves it out",
		() =>
			Effect.gen(function* () {
				const registry = makeFakeRegistry({
					app: {
						"1.0.0": {
							optionalDependencies: { any: "1.0.0", gnu: "1.0.0", musl: "1.0.0" },
						},
					},
					any: { "1.0.0": { platforms: ["linux"], size: 1 * MB } },
					gnu: { "1.0.0": { platforms: ["linux-x64"], size: 10 * MB } },
					musl: { "1.0.0": { platforms: ["linux-x64-musl"], size: 100 * MB } },
				});
				const resolution = yield* plan([parseSpec("app@1.0.0")], {
					...defaultBundleOptions,
					ecosystems: fakeEcosystems,
					outDir: "out",
				}).pipe(
					Effect.provide(
						Layer.merge(layerServing(registry.service), Progress.layerSilent),
					),
				);
				expect(resolution.platformFiles?.platforms).toEqual([
					{ platform: "linux", bytes: 111 * MB, exact: true, complete: true },
					{ platform: "linux-x64", bytes: 111 * MB, exact: true, complete: true },
					{ platform: "linux-x64-musl", bytes: 100 * MB, exact: true, complete: true },
				]);
			}),
	);
});

describe("measuring", () => {
	it.effect(
		"announces the phase only when some registry can be asked, counting those files",
		() =>
			Effect.gen(function* () {
				const phases = (registryOptions: FakeRegistryOptions) =>
					Effect.gen(function* () {
						const events: Array<ProgressEvent> = [];
						const registry = makeFakeRegistry(
							catalog({
								linux: { unpackedSize: 200 * MB },
								darwin: { unpackedSize: 200 * MB },
								win: { size: 1 * MB },
							}),
							registryOptions,
						);
						yield* plan([parseSpec("app@1.0.0")], {
							...defaultBundleOptions,
							ecosystems: fakeEcosystems,
							outDir: "out",
						}).pipe(
							Effect.provide(
								Layer.merge(
									layerServing(registry.service),
									Progress.layerCallback((event) => events.push(event)),
								),
							),
						);
						return events.filter(
							(event) =>
								(event._tag === "PhaseStarted" ||
									event._tag === "PhaseCompleted") &&
								event.phase === Phase.Measure,
						);
					});
				expect.soft(yield* phases({})).toEqual([]);
				expect.soft(yield* phases({ probedSizes: {} })).toEqual([
					{ _tag: "PhaseStarted", phase: Phase.Measure, total: 2 },
					{ _tag: "PhaseCompleted", phase: Phase.Measure },
				]);
			}),
	);

	it.effect("keeps a file's bound when asking its size fails", () =>
		Effect.gen(function* () {
			const bounded = {
				linux: { unpackedSize: 200 * MB },
				darwin: { unpackedSize: 200 * MB },
				win: { size: 1 * MB },
			};
			const { resolution } = yield* planned(bounded, undefined, {
				probedSizes: { "bin-darwin-1.0.0.tgz": 5 * MB },
				probeFails: ["bin-linux-1.0.0.tgz"],
			});
			expect.soft(resolution.platformFiles?.bytes).toBe(206 * MB);
			expect.soft(resolution.platformFiles?.exact).toBe(false);
		}),
	);

	it.effect("measures a lockfile's packages, and refuses them over a limit", () =>
		Effect.gen(function* () {
			const pinned = lockedTree({
				roots: [{ prod: "app@1.0.0", specifier: "1.0.0" }],
				packages: {
					"app@1.0.0": [
						"util@1.0.0",
						{ optional: "bin-linux@1.0.0" },
						{ optional: "bin-darwin@1.0.0" },
						{ optional: "bin-win@1.0.0" },
					],
					"util@1.0.0": [],
					"bin-linux@1.0.0": [],
					"bin-darwin@1.0.0": [],
					"bin-win@1.0.0": [],
				},
			});
			const registry = makeFakeRegistry(catalog(exact));
			const error = yield* Effect.flip(
				planLocked(pinned, {
					...defaultBundleOptions,
					ecosystems: fakeEcosystems,
					outDir: "out",
					platformThreshold: 95,
				}).pipe(
					Effect.provide(
						Layer.merge(layerServing(registry.service), Progress.layerSilent),
					),
				),
			);
			expect(error).toBeInstanceOf(PlatformThresholdError);
		}),
	);
});

describe("the refusal", () => {
	const files = (over: Partial<PlatformFiles>): PlatformFiles => ({
		files: 6,
		bytes: 600 * MB,
		exactBytes: 600 * MB,
		exact: true,
		complete: true,
		bounded: [],
		unknown: 0,
		ecosystems: ["fake"],
		platforms: ["a", "b", "c", "d", "e", "f"].map((name, at) => ({
			platform: `linux-${name}`,
			bytes: (at + 1) * 10 * MB,
			exact: true,
			complete: true,
		})),
		threshold: 100,
		thresholdGiven: true,
		exceeded: true,
		...over,
	});

	it("says how much is known when some sizes are bounds, and how many more platforms fit", () => {
		expect(
			new PlatformThresholdError(
				files({ exact: false, bounded: ["fake"], exactBytes: 150 * MB }),
			).message,
		).toBe(
			"the bundle would hold at least 150 MB of platform-specific files for 6 platforms, over the " +
				"100 MB that --platform-threshold allows. Each of these fits alone: linux-f (60 MB), " +
				"linux-e (50 MB), linux-d (40 MB), linux-c (30 MB) and 2 more. Narrow it with --platform, " +
				"or raise --platform-threshold.",
		);
	});

	it.each([
		[[], "Raise --platform-threshold."],
		[
			["name fewer interpreters with --python"],
			"Name fewer interpreters with --python, or raise --platform-threshold.",
		],
	])("with one platform left, names no platform and ends %j", (narrowings, close) => {
		const one = files({
			platforms: [{ platform: "linux-x64", bytes: 600 * MB, exact: true, complete: true }],
		});
		expect(new PlatformThresholdError(one, narrowings).message).toBe(
			"the bundle would hold 600 MB of platform-specific files for 1 platform, over the 100 MB " +
				`that --platform-threshold allows. ${close}`,
		);
	});
});

describe("the refusal's advice under uncertainty", () => {
	const base = {
		files: 2,
		exactBytes: 120 * MB,
		bounded: ["fake"],
		unknown: 0,
		ecosystems: ["fake"],
		threshold: 100,
		thresholdGiven: true,
		exceeded: true,
	};

	it("says no platform is known to fit while any platform's size is a bound", () => {
		const files: PlatformFiles = {
			...base,
			bytes: 320 * MB,
			exact: false,
			complete: true,
			platforms: [
				{ platform: "linux-x64", bytes: 120 * MB, exact: true, complete: true },
				{ platform: "win32-x64", bytes: 200 * MB, exact: false, complete: true },
			],
		};
		expect(new PlatformThresholdError(files).message).toContain(
			"No single platform is known to fit; the smallest reported, linux-x64, would hold 120 MB.",
		);
		const bound: PlatformFiles = {
			...files,
			platforms: [
				{ platform: "linux-x64", bytes: 150 * MB, exact: true, complete: true },
				{ platform: "win32-x64", bytes: 110 * MB, exact: false, complete: true },
			],
		};
		expect(new PlatformThresholdError(bound).message).toContain(
			"No single platform is known to fit; the smallest reported, win32-x64, would hold up to 110 MB.",
		);
	});

	it("names no platform some of whose files have no size", () => {
		const files: PlatformFiles = {
			...base,
			bytes: 120 * MB,
			exact: false,
			complete: false,
			bounded: [],
			unknown: 1,
			platforms: [
				{ platform: "linux-x64", bytes: 120 * MB, exact: true, complete: true },
				{ platform: "win32-x64", bytes: 0, exact: false, complete: false },
			],
		};
		expect(new PlatformThresholdError(files).message).not.toContain("win32-x64");
	});
});

describe("a file two versions share", () => {
	it.effect("counts once, under the platforms either names", () =>
		Effect.gen(function* () {
			const shared = "https://fake.registry.test/bin/bin.tgz";
			const registry = makeFakeRegistry({
				app: { "1.0.0": { optionalDependencies: { a: "1.0.0", b: "1.0.0" } } },
				a: { "1.0.0": { platforms: ["linux-x64"], size: 10 * MB, tarball: shared } },
				b: { "1.0.0": { platforms: ["win32-x64"], size: 10 * MB, tarball: shared } },
			});
			const resolution = yield* plan([parseSpec("app@1.0.0")], {
				...defaultBundleOptions,
				ecosystems: fakeEcosystems,
				outDir: "out",
			}).pipe(
				Effect.provide(Layer.merge(layerServing(registry.service), Progress.layerSilent)),
			);
			expect.soft(resolution.platformFiles?.files).toBe(1);
			expect
				.soft(resolution.platformFiles?.platforms.map((each) => each.platform))
				.toEqual(["linux-x64", "win32-x64"]);
		}),
	);
});

/** `app@1.0.0` planned against `published`, with `platformThreshold`. */
const planWith = (published: Catalog, platformThreshold?: number) => {
	const registry = makeFakeRegistry(published);
	return plan([parseSpec("app@1.0.0")], {
		...defaultBundleOptions,
		ecosystems: fakeEcosystems,
		outDir: "out",
		platformThreshold,
	}).pipe(Effect.provide(Layer.merge(layerServing(registry.service), Progress.layerSilent)));
};

describe("what a narrowing would hold", () => {
	it.effect(
		"counts a required platform file under every platform, so no platform is offered as fitting",
		() =>
			Effect.gen(function* () {
				const published: Catalog = {
					app: {
						"1.0.0": {
							dependencies: { "bin-linux": "1.0.0" },
							optionalDependencies: { "bin-win": "1.0.0" },
						},
					},
					"bin-linux": { "1.0.0": { platforms: ["linux-x64"], size: 120 * MB } },
					"bin-win": { "1.0.0": { platforms: ["win32-x64"], size: 10 * MB } },
				};
				const resolution = yield* planWith(published);
				expect.soft(resolution.platformFiles?.platforms).toEqual([
					{ platform: "linux-x64", bytes: 120 * MB, exact: true, complete: true },
					{ platform: "win32-x64", bytes: 130 * MB, exact: true, complete: true },
				]);
				const error = yield* Effect.flip(planWith(published, 100));
				expect
					.soft(error.message)
					.toContain("No single platform fits; the smallest, linux-x64");
			}),
	);

	it.effect("leaves out what an optional ancestor takes with it, as narrowing does", () =>
		Effect.gen(function* () {
			const published: Catalog = {
				app: {
					"1.0.0": { optionalDependencies: { "linux-parent": "1.0.0", win: "1.0.0" } },
				},
				"linux-parent": {
					"1.0.0": {
						platforms: ["linux-x64"],
						size: 1 * MB,
						dependencies: { "linux-child": "1.0.0" },
					},
				},
				"linux-child": { "1.0.0": { platforms: ["linux-x64"], size: 120 * MB } },
				win: { "1.0.0": { platforms: ["win32-x64"], size: 10 * MB } },
			};
			const resolution = yield* planWith(published);
			expect.soft(resolution.platformFiles?.platforms).toEqual([
				{ platform: "linux-x64", bytes: 121 * MB, exact: true, complete: true },
				{ platform: "win32-x64", bytes: 10 * MB, exact: true, complete: true },
			]);
			const error = yield* Effect.flip(planWith(published, 100));
			expect.soft(error.message).toContain("This one fits alone: win32-x64 (10 MB).");
		}),
	);

	it.effect("counts a requested platform package under every platform", () =>
		Effect.gen(function* () {
			const registry = makeFakeRegistry({
				"bin-linux": { "1.0.0": { platforms: ["linux-x64"], size: 120 * MB } },
				"bin-win": { "1.0.0": { platforms: ["win32-x64"], size: 10 * MB } },
			});
			const resolution = yield* plan(
				[parseSpec("bin-linux@1.0.0"), parseSpec("bin-win@1.0.0")],
				{
					...defaultBundleOptions,
					ecosystems: fakeEcosystems,
					outDir: "out",
				},
			).pipe(
				Effect.provide(Layer.merge(layerServing(registry.service), Progress.layerSilent)),
			);
			expect(resolution.platformFiles?.platforms.map((each) => each.bytes)).toEqual([
				130 * MB,
				130 * MB,
			]);
		}),
	);

	it.effect.each([
		["exactly at the limit keeps the bundle", 100 * MB, false],
		["one byte over the limit refuses it", 100 * MB + 1, true],
	] as const)("files %s", ([_case, size, refused]) =>
		Effect.gen(function* () {
			const outcome = yield* Effect.result(
				planWith(
					{
						app: { "1.0.0": { optionalDependencies: { bin: "1.0.0" } } },
						bin: { "1.0.0": { platforms: ["linux-x64"], size } },
					},
					100,
				),
			);
			expect(Result.isFailure(outcome)).toBe(refused);
		}),
	);

	it.effect("adds up two ecosystems' files, each under the limit alone, against one limit", () =>
		Effect.gen(function* () {
			const ecosystems = makeEcosystems(new FakeEcosystem("fake"), [
				new FakeEcosystem("other"),
			]);
			const registry = makeFakeRegistry({
				app: { "1.0.0": { optionalDependencies: { bin: "1.0.0" } } },
				bin: { "1.0.0": { platforms: ["linux-x64"], size: 60 * MB } },
			});
			const error = yield* Effect.flip(
				plan(
					[
						Result.getOrThrow(parseRouted("app@1.0.0", ecosystems)),
						Result.getOrThrow(parseRouted("other:app@1.0.0", ecosystems)),
					],
					{ ...defaultBundleOptions, ecosystems, outDir: "out", platformThreshold: 100 },
				).pipe(
					Effect.provide(
						Layer.merge(layerServing(registry.service), Progress.layerSilent),
					),
				),
			);
			expect.soft(error).toBeInstanceOf(PlatformThresholdError);
			expect.soft(error.message).toContain("would hold 120 MB");
		}),
	);
});

/** The catalog of the narrowing cases: an optional Linux parent whose Linux child is 120 MB, and a 10 MB Windows binary. */
const parentAndChild = (childEdge: Readonly<Record<string, string>>): Catalog => ({
	app: { "1.0.0": { optionalDependencies: { "linux-parent": "1.0.0", win: "1.0.0" } } },
	"linux-parent": {
		"1.0.0": {
			platforms: ["linux-x64"],
			size: 1 * MB,
			dependencies: childEdge,
		},
	},
	"linux-child": { "1.0.0": { platforms: ["linux-x64"], size: 120 * MB } },
	win: { "1.0.0": { platforms: ["win32-x64"], size: 10 * MB } },
});

/** What a plan of `published` holds of each platform, and what the plan narrowed to it holds. */
const advertisedAndNarrowed = (
	published: Catalog,
	planFor: (ecosystems: Ecosystems) => ReturnType<typeof plan>,
) =>
	Effect.gen(function* () {
		const run = (ecosystems: Ecosystems) =>
			planFor(ecosystems).pipe(
				Effect.provide(
					Layer.merge(
						layerServing(makeFakeRegistry(published).service),
						Progress.layerSilent,
					),
				),
			);
		const whole = yield* run(fakeEcosystems);
		const advertised = whole.platformFiles?.platforms ?? [];
		const narrowed = yield* Effect.forEach(advertised, ({ platform }) =>
			run(fakeEcosystemsWith({ platforms: [platform] })).pipe(
				Effect.map((resolution) => ({ platform, bytes: resolution.platformFiles?.bytes })),
			),
		);
		return {
			advertised: advertised.map(({ platform, bytes }) => ({ platform, bytes })),
			narrowed,
		};
	});

describe("what a narrowing would hold, against the narrowed plan", () => {
	it.effect("follows an alias to the package it names", () =>
		Effect.gen(function* () {
			const { advertised, narrowed } = yield* advertisedAndNarrowed(
				parentAndChild({ child: "alias:linux-child@1.0.0" }),
				(ecosystems) =>
					plan([parseSpec("app@1.0.0")], {
						...defaultBundleOptions,
						ecosystems,
						outDir: "out",
					}),
			);
			expect.soft(advertised).toEqual([
				{ platform: "linux-x64", bytes: 121 * MB },
				{ platform: "win32-x64", bytes: 10 * MB },
			]);
			expect.soft(narrowed).toEqual(advertised);
		}),
	);

	it.effect(
		"keeps a package a deeper required edge needs, though an optional edge came first",
		() =>
			Effect.gen(function* () {
				const { advertised, narrowed } = yield* advertisedAndNarrowed(
					{
						app: {
							"1.0.0": {
								dependencies: { loader: "1.0.0" },
								optionalDependencies: { "bin-linux": "1.0.0", win: "1.0.0" },
							},
						},
						loader: { "1.0.0": { dependencies: { "bin-linux": "1.0.0" } } },
						"bin-linux": { "1.0.0": { platforms: ["linux-x64"], size: 120 * MB } },
						win: { "1.0.0": { platforms: ["win32-x64"], size: 10 * MB } },
					},
					(ecosystems) =>
						plan([parseSpec("app@1.0.0")], {
							...defaultBundleOptions,
							ecosystems,
							outDir: "out",
						}),
				);
				expect.soft(advertised).toEqual([
					{ platform: "linux-x64", bytes: 120 * MB },
					{ platform: "win32-x64", bytes: 130 * MB },
				]);
				expect.soft(narrowed).toEqual(advertised);
			}),
	);

	it.effect(
		"leaves out a lockfile's optional root as narrowing does, and keeps a required one",
		() =>
			Effect.gen(function* () {
				const pinned = lockedTree({
					roots: [
						{ optional: "linux-parent@1.0.0", specifier: "1.0.0" },
						{ optional: "win@1.0.0", specifier: "1.0.0" },
						{ prod: "util@1.0.0", specifier: "1.0.0" },
					],
					packages: {
						"linux-parent@1.0.0": ["linux-child@1.0.0"],
						"linux-child@1.0.0": [],
						"win@1.0.0": [],
						"util@1.0.0": [],
					},
				});
				const published: Catalog = {
					...parentAndChild({ "linux-child": "1.0.0" }),
					util: { "1.0.0": { platforms: ["darwin-arm64"], size: 5 * MB } },
				};
				const { advertised, narrowed } = yield* advertisedAndNarrowed(
					published,
					(ecosystems) =>
						planLocked(pinned, { ...defaultBundleOptions, ecosystems, outDir: "out" }),
				);
				expect.soft(advertised).toEqual([
					{ platform: "darwin-arm64", bytes: 5 * MB },
					{ platform: "linux-x64", bytes: 126 * MB },
					{ platform: "win32-x64", bytes: 15 * MB },
				]);
				expect.soft(narrowed).toEqual(advertised);
			}),
	);

	it.effect(
		"keeps a lockfile's edge its registry manifest does not declare with its parent",
		() =>
			Effect.gen(function* () {
				const pinned = lockedTree({
					roots: [{ prod: "app@1.0.0", specifier: "1.0.0" }],
					packages: {
						"app@1.0.0": [
							{ optional: "linux-parent@1.0.0" },
							{ optional: "win@1.0.0" },
						],
						"linux-parent@1.0.0": ["linux-child@1.0.0"],
						"linux-child@1.0.0": [],
						"win@1.0.0": [],
					},
				});
				const published = parentAndChild({});
				const { advertised, narrowed } = yield* advertisedAndNarrowed(
					published,
					(ecosystems) =>
						planLocked(pinned, { ...defaultBundleOptions, ecosystems, outDir: "out" }),
				);
				expect.soft(advertised).toEqual([
					{ platform: "linux-x64", bytes: 121 * MB },
					{ platform: "win32-x64", bytes: 10 * MB },
				]);
				expect.soft(narrowed).toEqual(advertised);
			}),
	);

	it.effect("lists no libc's platform that holds just what the platform without one holds", () =>
		Effect.gen(function* () {
			const resolution = yield* planWith({
				app: { "1.0.0": { optionalDependencies: { any: "1.0.0", musl: "1.0.0" } } },
				any: { "1.0.0": { platforms: ["linux-x64", "linux-x64-musl"], size: 120 * MB } },
				musl: { "1.0.0": { platforms: ["linux-x64-musl"], size: 10 * MB } },
			});
			expect(resolution.platformFiles?.platforms).toEqual([
				{ platform: "linux-x64", bytes: 130 * MB, exact: true, complete: true },
			]);
		}),
	);

	it.effect("lists a libc's platform that holds less, though its file is shared", () =>
		Effect.gen(function* () {
			const shared = "https://fake.registry.test/bin/bin.tgz";
			const { advertised, narrowed } = yield* advertisedAndNarrowed(
				{
					app: {
						"1.0.0": {
							optionalDependencies: { musl: "1.0.0", gnu: "1.0.0", big: "1.0.0" },
						},
					},
					musl: {
						"1.0.0": { platforms: ["linux-x64-musl"], size: 120 * MB, tarball: shared },
					},
					gnu: { "1.0.0": { platforms: ["linux-x64"], size: 120 * MB, tarball: shared } },
					big: { "1.0.0": { platforms: ["linux-x64"], size: 200 * MB } },
				},
				(ecosystems) =>
					plan([parseSpec("app@1.0.0")], {
						...defaultBundleOptions,
						ecosystems,
						outDir: "out",
					}),
			);
			expect.soft(advertised).toEqual([
				{ platform: "linux-x64", bytes: 320 * MB },
				{ platform: "linux-x64-musl", bytes: 120 * MB },
			]);
			expect.soft(narrowed).toEqual(advertised);
		}),
	);
});
