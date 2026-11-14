import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { plan } from "../src/bundle.js";
import { PlatformThresholdError } from "../src/errors.js";
import { defaultBundleOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import { fakeEcosystems, parseSpec } from "./fake-ecosystem.js";
import type { Catalog, FakeRegistryOptions } from "./fake-registry.js";
import { layerServing, makeFakeRegistry } from "./fake-registry.js";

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
