import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { plan, planLocked } from "../src/bundle.js";
import { Phase } from "../src/enums/phase.js";
import { PlatformThresholdError } from "../src/errors.js";
import { defaultBundleOptions } from "../src/options.js";
import type { PlatformFiles } from "../src/platform-files.js";
import type { ProgressEvent } from "../src/progress.js";
import * as Progress from "../src/progress.js";
import { fakeEcosystems, parseSpec } from "./fake-ecosystem.js";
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
				{ platform: "darwin-arm64", bytes: 90 * MB, exact: true },
				{ platform: "linux-x64", bytes: 100 * MB, exact: true },
				{ platform: "win32-x64", bytes: 80 * MB, exact: true },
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
					{ platform: "linux", bytes: 111 * MB, exact: true },
					{ platform: "linux-x64", bytes: 111 * MB, exact: true },
					{ platform: "linux-x64-musl", bytes: 100 * MB, exact: true },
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
		bounded: [],
		unknown: 0,
		ecosystems: ["fake"],
		platforms: ["a", "b", "c", "d", "e", "f"].map((name, at) => ({
			platform: `linux-${name}`,
			bytes: (at + 1) * 10 * MB,
			exact: true,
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
			platforms: [{ platform: "linux-x64", bytes: 600 * MB, exact: true }],
		});
		expect(new PlatformThresholdError(one, narrowings).message).toBe(
			"the bundle would hold 600 MB of platform-specific files for 1 platform, over the 100 MB " +
				`that --platform-threshold allows. ${close}`,
		);
	});
});
