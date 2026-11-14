import { describe, expect, it } from "vitest";

import { makeEcosystems } from "../src/ecosystem/ecosystems.js";
import { buildManifest } from "../src/manifest.js";
import { defaultBundleOptions } from "../src/options.js";
import type { Resolution, RootResolution } from "../src/resolve.js";
import { FakeEcosystem, parseSpec } from "./fake-ecosystem.js";

const ecosystems = makeEcosystems(
	new FakeEcosystem("fake", { environments: ["current", "legacy", "older"] }),
);

/** A root of `name@1.0.0` with no packages, bundled for `environments`. */
const root = (name: string, environments?: ReadonlyArray<string>): RootResolution => ({
	spec: parseSpec(`${name}@1.0.0`),
	ecosystem: "fake",
	versions: ["1.0.0"],
	closures: new Map(),
	closure: [],
	...(environments === undefined ? {} : { environments }),
});

const manifestOf = (roots: ReadonlyArray<RootResolution>) => {
	const resolution: Resolution = { roots, packages: [], warnings: [] };
	return buildManifest({
		resolution,
		included: [],
		options: { ...defaultBundleOptions, outDir: "out", ecosystems },
		registry: { kind: "fake", url: "https://fake.registry.test/" },
		toolVersion: "test",
		sizes: new Map(),
	});
};

describe("buildManifest — environments", () => {
	it("records the environments each root is bundled for", () => {
		const manifest = manifestOf([root("app", ["legacy"]), root("other")]);

		expect(manifest.roots.map((each) => each.environments)).toEqual([["legacy"], undefined]);
	});

	it.each([
		[
			[["legacy"], ["current"]],
			["current", "legacy"],
		],
		[[["older"]], ["older"]],
		[
			[["legacy"], undefined],
			["current", "legacy", "older"],
		],
	] as const)(
		"hands an ecosystem the environments its roots %j are bundled for, in its order: %j",
		(bundledFor, expected) => {
			const manifest = manifestOf(
				bundledFor.map((environments, index) => root(`app${index}`, environments)),
			);

			expect(manifest.options["fakeEnvironments"]).toEqual(expected);
		},
	);

	it("hands the default ecosystem every environment it has in a run with no roots", () => {
		expect(manifestOf([]).options["fakeEnvironments"]).toEqual(["current", "legacy", "older"]);
	});
});
