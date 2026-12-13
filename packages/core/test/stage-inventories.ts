import { NodeCrypto } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { plan } from "../src/bundle.js";
import { downloadAll } from "../src/download.js";
import { planInventories, stagedInventory } from "../src/inventory.js";
import { nestsByEcosystem } from "../src/layout.js";
import type { BundleOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import type { PackageSpec } from "../src/spec.js";

export const stageInventories = (specs: ReadonlyArray<PackageSpec>, options: BundleOptions) =>
	Effect.gen(function* () {
		const resolution = yield* plan(specs, options);
		const plans = planInventories(resolution, options.ecosystems);
		const report = yield* downloadAll(resolution.packages, "stage", {
			...options,
			nested: nestsByEcosystem(resolution.packages),
		});
		const staged = plans.map((inventory) => stagedInventory(inventory, report.staged));
		return { plans, staged, report };
	}).pipe(
		Effect.provide(
			Layer.mergeAll(
				FileSystem.layerNoop({
					makeDirectory: () => Effect.void,
					writeFile: () => Effect.void,
				}),
				Path.layer,
				NodeCrypto.layerDigest,
				Progress.layerSilent,
			),
		),
	);
