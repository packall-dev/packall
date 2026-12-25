import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as fc from "fast-check";
import { expect, it } from "vitest";

import { defaultResolveOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import { resolve } from "../src/resolve.js";
import { fakeEcosystems, parseSpec } from "./fake-ecosystem.js";
import type { Catalog } from "./fake-registry.js";
import { layerFakeRegistry } from "./fake-registry.js";

const names = ["a", "b", "c", "d"] as const;
const versions = ["1.0.0", "2.0.0"] as const;

// Every edge pins a version the catalog publishes, so the model selects nothing.
const release = fc.record({
	dependencies: fc.dictionary(fc.constantFrom(...names), fc.constantFrom(...versions), {
		maxKeys: 3,
	}),
});
const releases = fc.record({ "1.0.0": release, "2.0.0": release });
const catalogs = fc.record({ a: releases, b: releases, c: releases, d: releases });
const roots = fc.uniqueArray(
	fc.constantFrom(...names.flatMap((name) => versions.map((version) => `${name}@${version}`))),
	{ minLength: 1, maxLength: 3 },
);

// Generated graphs rarely hold a long path, so this one runs through all eight packages.
const chain = {
	a: { "1.0.0": { dependencies: { b: "1.0.0" } }, "2.0.0": { dependencies: { b: "2.0.0" } } },
	b: { "1.0.0": { dependencies: { c: "1.0.0" } }, "2.0.0": { dependencies: { c: "2.0.0" } } },
	c: { "1.0.0": { dependencies: { d: "1.0.0" } }, "2.0.0": { dependencies: { d: "2.0.0" } } },
	d: { "1.0.0": { dependencies: { a: "2.0.0" } }, "2.0.0": { dependencies: {} } },
} as const;

// Shares no code with the walk, so one fault cannot break both.
const reachable = (catalog: Catalog, root: string): ReadonlyArray<string> => {
	const reached = new Set([root]);
	// The loop also visits the nodes it adds.
	for (const node of reached) {
		const [name = "", version = ""] = node.split("@");
		const dependencies = catalog[name]?.[version]?.dependencies ?? {};
		for (const edge of Object.entries(dependencies)) reached.add(edge.join("@"));
	}
	return [...reached].toSorted();
};

/** Every root and edge that leads to each of `nodes`, as `root` or the package the edge leaves. */
const arrivals = (catalog: Catalog, specs: ReadonlyArray<string>, nodes: ReadonlyArray<string>) =>
	nodes.map((node) => [
		node,
		[
			...(specs.includes(node) ? ["root"] : []),
			...nodes.filter((from) => {
				const [name = "", version = ""] = from.split("@");
				const [target = "", wanted] = node.split("@");
				return catalog[name]?.[version]?.dependencies?.[target] === wanted;
			}),
		].toSorted(),
	]);

it("resolves each root to exactly the packages its edges reach, with every reason", async () => {
	await fc.assert(
		fc.asyncProperty(catalogs, roots, async (catalog, specs) => {
			const resolution = await Effect.runPromise(
				resolve(specs.map(parseSpec), {
					...defaultResolveOptions,
					ecosystems: fakeEcosystems,
				}).pipe(
					Effect.provide(Layer.merge(layerFakeRegistry(catalog), Progress.layerSilent)),
				),
			);
			const expected = specs.map((spec) => reachable(catalog, spec));

			expect(resolution.roots.map((root) => root.closure.toSorted())).toEqual(
				expected.map((nodes) => nodes.map((node) => `fake:${node}`)),
			);
			expect(
				resolution.packages.map((pkg) => [
					`${pkg.name}@${pkg.version}`,
					pkg.reasons
						.map((reason) => (reason._tag === "Root" ? "root" : reason.from))
						.toSorted(),
				]),
			).toEqual(arrivals(catalog, specs, [...new Set(expected.flat())].toSorted()));
		}),
		{ seed: 277, numRuns: 200, examples: [[chain, ["a@1.0.0"]]] },
	);
});
