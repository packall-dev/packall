import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { planLocked } from "../src/bundle.js";
import type { Inventory, StagedFile } from "../src/inventory.js";
import { planInventories, stagedInventory } from "../src/inventory.js";
import { defaultBundleOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import { projectInventories } from "../src/projection.js";
import { defined } from "./defined.js";
import { fakeEcosystems, fakeEcosystemsWith, parseSpec } from "./fake-ecosystem.js";
import { layerServing, makeFakeRegistry } from "./fake-registry.js";
import { lockedTree } from "./locked-tree.js";
import { stageInventories } from "./stage-inventories.js";

describe("engine inventories", () => {
	it.effect(
		"keeps a locked root and the same freshly resolved target with distinct memberships",
		() =>
			Effect.gen(function* () {
				const ecosystems = fakeEcosystemsWith({ skip: ["dev"] });
				const { service, log } = makeFakeRegistry({
					"@scope/app": { "1.0.0": { dependencies: { lib: "^1.0.0" } } },
					lib: { "1.0.0": {}, "1.1.0": {} },
				});
				const lock = lockedTree({
					roots: [
						{ dev: "skipped@1.0.0", specifier: "1.0.0" },
						{ prod: "@scope/app@1.0.0", specifier: "^1.0.0" },
					],
					packages: { "@scope/app@1.0.0": ["lib@1.0.0"], "lib@1.0.0": [] },
				});
				const resolution = yield* planLocked(lock, {
					...defaultBundleOptions,
					outDir: "out",
					ecosystems,
					dryRun: true,
					allVersions: true,
					specs: [parseSpec("@scope/app@1.0.0"), parseSpec("lib@^1.0.0")],
				}).pipe(
					Effect.provide(Layer.mergeAll(layerServing(service), Progress.layerSilent)),
				);
				const inventory = defined(planInventories(resolution, ecosystems)[0]);
				expect
					.soft(
						inventory.requests.map(({ targets }) =>
							targets.map((target) => target.members),
						),
					)
					.toEqual([
						[["fake:@scope/app@1.0.0", "fake:lib@1.1.0"]],
						[["fake:lib@1.1.0"], ["fake:lib@1.0.0"]],
						[["fake:@scope/app@1.0.0", "fake:lib@1.0.0"]],
					]);
				expect.soft(inventory.payloads).toHaveLength(3);
				const views = projectInventories([inventory], "per-spec", true);
				expect(
					views.map(({ packages }) => packages.map(({ instance }) => instance.id)),
				).toEqual([
					["fake:@scope/app@1.0.0", "fake:lib@1.1.0", "fake:lib@1.0.0"],
					["fake:lib@1.1.0"],
					["fake:lib@1.0.0"],
				]);
				expect.soft(inventory.payloads[0]?.placement).toEqual({
					_tag: "Movable",
					treePath: "@scope/app/app-1.0.0.tgz",
					flatName: "@scope-app@1.0.0.tgz",
				});
				expect(log.downloads).toEqual([]);
			}),
	);

	it.effect("keeps separate references when two packages share a filename, URL and digest", () =>
		Effect.gen(function* () {
			const file = {
				filename: "shared.tgz",
				tarball: "https://cdn.example/shared.tgz",
				content: "shared",
			};
			const { service } = makeFakeRegistry({
				a: { "1.0.0": file },
				b: { "1.0.0": file },
			});
			const { staged } = yield* stageInventories(
				[parseSpec("a@1.0.0"), parseSpec("b@1.0.0")],
				{ ...defaultBundleOptions, ecosystems: fakeEcosystems, outDir: "out" },
			).pipe(Effect.provide(layerServing(service)));
			const inventory = defined(staged[0]);
			const ids = inventory.packages.map((pkg) => defined(pkg.files[0]).payloadId);
			expect.soft(new Set(ids).size).toBe(2);
			expect.soft(inventory.payloads.map((payload) => payload.id)).toEqual(ids);
			expect(inventory.payloads.map((payload) => payload.staged.path)).toEqual([
				"stage/a/shared.tgz",
				"stage/b/shared.tgz",
			]);
		}),
	);

	it.effect.each([
		{ first: "ß.whl", second: "ẞ.whl" },
		{ first: "kit.whl", second: "ki\u200bt.whl" },
		{ first: "ᾳ\u0308.whl", second: "α\u0308ι.whl" },
		{ first: "ᾳ\u0308\u200b.whl", second: "αι\u0308.whl" },
	])("stages possible aliases $first and $second in separate slots", ({ first, second }) =>
		Effect.gen(function* () {
			const { service } = makeFakeRegistry({
				a: { "1.0.0": { files: [{ filename: first }, { filename: second }] } },
			});
			const { staged } = yield* stageInventories([parseSpec("a@1.0.0")], {
				...defaultBundleOptions,
				ecosystems: fakeEcosystems,
				outDir: "out",
			}).pipe(Effect.provide(layerServing(service)));
			expect(defined(staged[0]).payloads.map(({ staged: file }) => file.path)).toEqual([
				"stage/0",
				"stage/1",
			]);
		}),
	);

	it("rejects a selected version with a missing closure or an unknown member", () => {
		const root = {
			ecosystem: "fake",
			spec: parseSpec("app@1.0.0"),
			versions: ["1.0.0"],
			closure: ["fake:app@1.0.0"],
		};
		const adapt = (closures: ReadonlyMap<string, ReadonlyArray<string>>) =>
			planInventories(
				{ roots: [{ ...root, closures }], packages: [], warnings: [] },
				fakeEcosystems,
			);
		expect(() => adapt(new Map())).toThrow("Missing closure for request 0 at 1.0.0");
		expect(() => adapt(new Map([["1.0.0", root.closure]]))).toThrow(
			"Unknown member fake:app@1.0.0",
		);
	});
});

it("keeps a manager tree together without inventing package identities or per-request targets", () => {
	const files = [
		{ payloadId: "lock", relativePath: "pnpm-lock.yaml" },
		{ payloadId: "store", relativePath: "store/files/ab/cd" },
	] as const;
	const inventory: Inventory = {
		registration: "pnpm",
		requests: [
			{ id: 0, spec: "app", targets: [] },
			{ id: 1, spec: "lib", targets: [] },
		],
		packages: [],
		groups: [{ id: "workspace", prefixable: true, requestIds: [0, 1], files }],
		payloads: files.map(({ payloadId, relativePath }) => ({
			id: payloadId,
			filename: defined(relativePath.split("/").at(-1)),
			source: { path: relativePath },
			hashes: [],
			placement: { _tag: "Fixed", groupId: "workspace" },
		})),
		supportsManifestV2: false,
	};
	const staged = new Map<string, StagedFile>([
		["store", { path: "stage/1", bytes: 42, verification: { _tag: "Skipped" } }],
	]);
	expect(() => stagedInventory(inventory, staged)).toThrow("Missing staged payload lock");
	staged.set("lock", { path: "stage/2", bytes: 15, verification: { _tag: "Skipped" } });
	const completed = stagedInventory(inventory, staged);
	for (const layout of ["single", "dir"] as const) {
		const view = defined(projectInventories([completed], layout, false)[0]);
		expect(view.files.map((file) => file.path)).toEqual([
			"pnpm-lock.yaml",
			"store/files/ab/cd",
		]);
	}
	expect(() => projectInventories([completed], "flat", false)).toThrow("fixed tree");
	expect(() => projectInventories([completed], "per-spec", false)).toThrow("joint group");
	expect(() => projectInventories([completed], "dir", true)).toThrow("manifest v2");
	expect(() =>
		projectInventories([{ ...inventory, supportsManifestV2: true }], "dir", true),
	).toThrow("manifest v2");

	const other: Inventory = {
		...inventory,
		registration: "other",
		requests: [{ id: 2, spec: "other", targets: [] }],
		groups: [{ id: "workspace", prefixable: true, requestIds: [2], files }],
	};
	const mixed = defined(projectInventories([inventory, other], "dir", false)[0]);
	expect(mixed.files.map((file) => file.path)).toEqual([
		"pnpm/pnpm-lock.yaml",
		"pnpm/store/files/ab/cd",
		"other/pnpm-lock.yaml",
		"other/store/files/ab/cd",
	]);
	const anchored: Inventory = {
		...other,
		groups: [{ id: "workspace", prefixable: false, requestIds: [2], files }],
	};
	expect(() => projectInventories([inventory, anchored], "single", false)).toThrow("fixed tree");
	const independent: Inventory = {
		...other,
		requests: [
			{
				id: 2,
				spec: "app",
				targets: [{ name: "app", version: "1", members: ["workspace"] }],
			},
		],
		groups: [{ id: "workspace", prefixable: false, files }],
	};
	expect(projectInventories([independent], "per-spec", false)[0]?.files).toHaveLength(2);
	const overlap = { ...independent, groups: other.groups };
	expect(() => projectInventories([overlap], "dir", false)).toThrow("independent targets");
	const empty = structuredClone(other);
	Reflect.set(defined(empty.groups[0]), "requestIds", []);
	expect(() => projectInventories([empty], "single", false)).toThrow("empty joint");
	expect.soft(completed.groups).toEqual(inventory.groups);
	expect.soft(completed.payloads.map((payload) => payload.staged.bytes)).toEqual([15, 42]);
	expect(completed.packages).toEqual([]);
});
