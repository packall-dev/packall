import { createHash } from "node:crypto";

import { NodeCrypto } from "@effect/platform-node";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { planLocked } from "../src/bundle.js";
import { downloadAll } from "../src/download.js";
import { makeEcosystems } from "../src/ecosystem/ecosystems.js";
import { HashEncoding } from "../src/enums/hash-encoding.js";
import type { Inventory, StagedFile } from "../src/inventory.js";
import { planInventories, stagedInventory } from "../src/inventory.js";
import { defaultBundleOptions } from "../src/options.js";
import * as Progress from "../src/progress.js";
import type { PackageDist } from "../src/registry.js";
import type { Resolution, ResolvedPackage } from "../src/resolve.js";
import { keyOf } from "../src/resolve.js";
import { defined } from "./defined.js";
import { FakeEcosystem, parseSpec } from "./fake-ecosystem.js";
import { layerServing, makeFakeRegistry } from "./fake-registry.js";
import { lockedTree } from "./locked-tree.js";

class Tarballs extends FakeEcosystem {
	override treePath(name: string, dist: PackageDist) {
		return `${name}/-/${dist.filename}`;
	}

	override manifestEntry(dist: PackageDist & { integrity?: string; shasum?: string }) {
		return { integrity: dist.integrity, shasum: dist.shasum };
	}
}

class Wheels extends FakeEcosystem {
	override treePath(name: string, dist: PackageDist) {
		return `simple/${name}/${dist.filename}`;
	}

	override flatFileName(_name: string, _version: string, dist: PackageDist) {
		return dist.filename;
	}

	override manifestEntry(dist: PackageDist) {
		return {
			hashes: Object.fromEntries(
				dist.hashes.map(({ algorithm, digest }) => [algorithm, digest]),
			),
			tags: [dist.filename.slice("demo-1.0-".length, -4)],
		};
	}
}

const ecosystems = makeEcosystems(new Tarballs("npm"), [new Wheels("pypi", { separator: "==" })]);
const options = { ...defaultBundleOptions, ecosystems, outDir: "out" };
const staging = Layer.mergeAll(
	FileSystem.layerNoop({ makeDirectory: () => Effect.void, writeFile: () => Effect.void }),
	Path.layer,
	NodeCrypto.layerDigest,
	Progress.layerSilent,
);

const wheel = (tag: string, content: string) => {
	const filename = `demo-1.0-${tag}-${tag}-win_amd64.whl`;
	const digest = createHash("sha256").update(content).digest("hex").toUpperCase();
	return {
		filename,
		tarball: `https://files.example/${filename}`,
		size: 100,
		hashes: [{ algorithm: "sha256", digest, encoding: HashEncoding.Hex }],
	};
};

const first = wheel("cp312", "one");
const second = wheel("cp313", "second");
const environments = ["CPython 3.12", "CPython 3.13"];
const demo: ResolvedPackage = {
	ecosystem: "pypi",
	name: "demo",
	version: "1.0",
	registry: "https://index.example/simple/",
	reasons: [{ _tag: "Root", spec: "pypi:demo==1.0" }],
	environments,
	manifest: { name: "demo", version: "1.0", metadata: {}, edges: [], dists: [first, second] },
};
const sri = createHash("sha512").update("tarball").digest("base64");
const tarball = {
	filename: "ms-2.1.3.tgz",
	tarball: "https://user:password@cdn.example/download",
	integrity: `sha256-other sha512-${sri}`,
	shasum: createHash("sha1").update("tarball").digest("hex"),
	hashes: [
		{ algorithm: "sha256", encoding: HashEncoding.Base64, digest: "other" },
		{ algorithm: "sha512", encoding: HashEncoding.Base64, digest: sri },
	],
};
const ms: ResolvedPackage = {
	ecosystem: "npm",
	name: "ms",
	version: "2.1.3",
	registry: "https://mirror.example/",
	reasons: [{ _tag: "Root", spec: "ms@2.1.3" }],
	manifest: { name: "ms", version: "2.1.3", metadata: {}, edges: [], dists: [tarball] },
};

const root = (pkg: ResolvedPackage) => ({
	ecosystem: pkg.ecosystem,
	spec: {
		...parseSpec(`${pkg.name}@${pkg.version}`),
		ecosystem: pkg.ecosystem === "npm" ? undefined : pkg.ecosystem,
	},
	environments: pkg.environments,
	versions: [pkg.version],
	closures: new Map([[pkg.version, [keyOf(pkg)]]]),
	closure: [keyOf(pkg)],
});

const mixed: Resolution = {
	roots: [root(ms), root(demo), root(ms)],
	packages: [ms, demo],
	warnings: [],
};

const downloads = () => {
	const files = [
		{ filename: first.filename, content: "one" },
		{ filename: second.filename, content: "second" },
	] as const;
	const { service, log } = makeFakeRegistry(
		{ ms: { "2.1.3": { content: "tarball" } } },
		{
			registryUrl: ms.registry,
			mirrors: { [demo.registry]: { demo: { "1.0": { files } } } },
		},
	);
	return { layer: Layer.mergeAll(staging, layerServing(service)), log };
};

describe("engine inventories", () => {
	it.effect(
		"keeps a locked root and the same freshly resolved target with distinct memberships",
		() =>
			Effect.gen(function* () {
				const { service, log } = makeFakeRegistry({
					"@scope/app": { "1.0.0": { dependencies: { lib: "^1.0.0" } } },
					lib: { "1.0.0": {}, "1.1.0": {} },
				});
				const lock = lockedTree({
					roots: [{ prod: "@scope/app@1.0.0", specifier: "^1.0.0" }],
					packages: { "@scope/app@1.0.0": ["lib@1.0.0"], "lib@1.0.0": [] },
				});
				const resolution = yield* planLocked(lock, {
					...options,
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
						[["npm:@scope/app@1.0.0", "npm:lib@1.1.0"]],
						[["npm:lib@1.1.0"], ["npm:lib@1.0.0"]],
						[["npm:@scope/app@1.0.0", "npm:lib@1.0.0"]],
					]);
				expect.soft(inventory.payloads).toHaveLength(3);
				expect.soft(inventory.payloads[0]?.placement).toEqual({
					_tag: "Movable",
					treePath: "@scope/app/-/app-1.0.0.tgz",
					flatName: "@scope-app@1.0.0.tgz",
				});
				expect(log.downloads).toEqual([]);
			}),
	);

	it.effect("joins one npm tarball and two wheels to measured files by ID, before layout", () =>
		Effect.gen(function* () {
			const [npm, pypi] = planInventories(mixed, ecosystems);
			const { layer, log } = downloads();
			const report = yield* downloadAll(mixed.packages, "stage", {
				...options,
				nested: true,
			}).pipe(Effect.provide(layer));
			const js = stagedInventory(defined(npm), report.staged);
			const python = stagedInventory(defined(pypi), report.staged);
			expect.soft(js.requests.map(({ id }) => id)).toEqual([0, 2]);
			expect
				.soft(python.requests)
				.toMatchObject([{ id: 1, spec: "pypi:demo==1.0", environments }]);
			expect.soft(log.downloads.toSorted()).toEqual(["demo@1.0", "demo@1.0", "ms@2.1.3"]);
			expect.soft(js.packages).toMatchObject([
				{
					registry: ms.registry,
					reasons: ms.reasons,
					files: [
						{
							payloadId: js.payloads[0]?.id,
							metadata: { integrity: tarball.integrity, shasum: tarball.shasum },
						},
					],
				},
			]);
			expect.soft(js.payloads).toMatchObject([
				{
					source: { url: tarball.tarball },
					hashes: tarball.hashes,
					placement: { treePath: "ms/-/ms-2.1.3.tgz", flatName: "ms@2.1.3.tgz" },
					staged: {
						bytes: 7,
						verification: { _tag: "Verified", computed: tarball.hashes[1] },
					},
				},
			]);
			expect.soft(python.packages).toMatchObject([{ environments }]);
			const files = defined(python.packages[0]).files;
			expect
				.soft(files.map((file) => file.payloadId))
				.toEqual(python.payloads.map((payload) => payload.id));
			expect
				.soft(files.map((file) => file.metadata.tags))
				.toEqual([["cp312-cp312-win_amd64"], ["cp313-cp313-win_amd64"]]);
			expect.soft(report.staged.size).toBe(3);
			expect.soft(report.sizes.get(keyOf(demo))).toEqual([3, 6]);
			for (const [index, dist] of [first, second].entries()) {
				const hash = defined(dist.hashes[0]);
				expect.soft(python.payloads[index]).toMatchObject({
					advertisedBytes: 100,
					hashes: [hash],
					placement: {
						treePath: `simple/demo/${dist.filename}`,
						flatName: dist.filename,
					},
					staged: {
						path: `stage/pypi/simple/demo/${dist.filename}`,
						bytes: index === 0 ? 3 : 6,
						verification: {
							_tag: "Verified",
							expected: hash,
							computed: { ...hash, digest: hash.digest.toLowerCase() },
						},
					},
				});
			}
			expect(defined(pypi).payloads[0]).not.toHaveProperty("staged");
		}),
	);

	it.effect.each([true, false])(
		"distinguishes unavailable hashes from disabled verification (verify=%s)",
		(verifyIntegrity) =>
			Effect.gen(function* () {
				const pkg: ResolvedPackage = {
					...demo,
					manifest: {
						...demo.manifest,
						dists: [
							{ ...first, hashes: [] },
							{
								...second,
								hashes: [
									{ algorithm: "md5", encoding: HashEncoding.Hex, digest: "abc" },
								],
							},
						],
					},
				};
				const report = yield* downloadAll([ms, pkg], "stage", {
					...options,
					nested: true,
					verifyIntegrity,
				}).pipe(Effect.provide(downloads().layer));
				const outcomes = [...report.staged.values()].map((file) => file.verification._tag);
				expect
					.soft(outcomes)
					.toEqual(
						verifyIntegrity
							? ["Verified", "Unverifiable", "Unverifiable"]
							: ["Skipped", "Skipped", "Skipped"],
					);
				expect.soft(report.unverified).toEqual([keyOf(pkg)]);
				expect(report.unverifiedFiles.get(keyOf(pkg))).toBe(2);
			}),
	);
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
	expect.soft(completed.groups).toEqual(inventory.groups);
	expect.soft(completed.payloads.map((payload) => payload.staged.bytes)).toEqual([15, 42]);
	expect(completed.packages).toEqual([]);
});
