import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeCrypto, NodeFileSystem, NodePath } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { vi } from "vitest";

import { Ecosystem, Layout } from "@packall/core";
import type { DistHash, Inventory, PackageManifest, Registry, SpecParse } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { Plugin } from "@packall/plugin";

export class Rules extends Ecosystem {
	readonly #suffix = "/pkg";
	readonly id = "registry";
	readonly lockfiles = [];
	parseSpec(raw: string): SpecParse {
		return {
			_tag: "Parsed",
			spec: {
				raw,
				name: raw,
				selector: { _tag: "Exact", version: "1" },
				condition: raw === "skip" ? "never" : undefined,
			},
		};
	}
	override conditionHolds() {
		return false;
	}
	formatPackage(name: string) {
		return name;
	}
	formatSpec(name: string) {
		return name;
	}
	readInputFile(): never {
		throw new Error("Unexpected input file");
	}
	selectVersions() {
		return Result.succeed(["1"]);
	}
	compareVersions() {
		return 0;
	}
	metadataFiles(manifest: PackageManifest) {
		return manifest.dists;
	}
	followsEdge() {
		return false;
	}
	edgeTarget(): never {
		throw new Error("Unexpected edge");
	}
	includes() {
		return true;
	}
	platformsOf() {
		return [];
	}
	manifestOptions() {
		return {};
	}
	treePath(name: string) {
		return name + this.#suffix;
	}
	flatFileName(name: string) {
		return name;
	}
	fileSafeName(name: string) {
		return name;
	}
	importGuide() {
		return { contents: "Registry", instructions: "Import packages" };
	}
	manifestEntry() {
		return {};
	}
	override indexFiles() {
		return [{ path: "index", contents: "packages" }];
	}
}

export const details = { id: "fixture", version: "1", description: "In memory" };
export const toolVersion = "test";
const bytes = new TextEncoder().encode("data");
type Fixture = Pick<Plugin.Any, "metadata"> & { readonly settings: {} };

export function engine(filename = "pkg") {
	const download = vi.fn<Registry.Service["download"]>(() => Effect.succeed(bytes));
	const registry = vi.fn<() => Effect.Effect<Registry.Service>>(() =>
		Effect.succeed<Registry.Service>({
			kind: "fixture",
			candidates: () => ["https://registry.test/"],
			preflight: Effect.void,
			download,
			packument: (name) =>
				Effect.succeed({
					name,
					distTags: {},
					versions: {
						"1": {
							name,
							version: "1",
							metadata: {},
							edges: [],
							dists: [
								{
									tarball: "https://registry.test/file",
									filename,
									hashes: [],
								},
							],
						},
					},
				}),
			metadata: () => Effect.succeed({ _tag: "Read", edges: [] }),
		}),
	);
	const rules = vi.fn<() => Rules>(() => new Rules());
	const plugin: Fixture & Plugin.Engine<never, never> = Plugin.make({
		...details,
		registry,
		rules,
	});
	return { registry, download, rules, plugin };
}

export type Input = Plugin.BundleInputs<{}>;
export function inventory(
	input: Input,
	relativePath = "store/lock",
	hashes: readonly DistHash[] = [],
): Inventory {
	const [first, ...rest] = input.requests;
	if (!first) throw new Error("Missing request");
	if (input.mode === "bundle") input.stage("file", bytes);
	return {
		registration: input.registration,
		requests: input.requests.map((request) => ({ ...request, targets: [] })),
		groups: [
			{
				id: "tree",
				prefixable: true,
				requestIds: [first.id, ...rest.map((r) => r.id)],
				files: [{ payloadId: "file", relativePath }],
			},
		],
		packages: [],
		payloads: [
			{
				id: "file",
				filename: "lock",
				source: { path: "lock" },
				hashes,
				placement: { _tag: "Fixed", groupId: "tree" },
			},
		],
		supportsManifestV2: false,
		guide: { contents: "Offline store", instructions: "Install from store/lock" },
	};
}

export function managerHost(
	prepareBundle: Plugin.Manager<Input, never>["prepareBundle"],
	capabilities = ["plan"],
) {
	const plugin: Fixture & Plugin.Manager<Input, never> = Plugin.make<{}>({
		...details,
		capabilities,
		prepareBundle,
	});
	return Host.make({
		toolVersion,
		default: "store",
		plugins: [["store", plugin]],
	});
}

export const dry = { specs: ["demo"], dryRun: true, report: "files", layout: Layout.Dir } as const;
export const storage = Layer.mergeAll(
	NodeFileSystem.layer,
	NodePath.layer,
	NodeCrypto.layerDigest,
	layerArchiver,
);
export const temp = async (use: (dir: string) => Promise<void>) => {
	const dir = await mkdtemp(join(tmpdir(), "packall-host-"));
	try {
		await use(dir);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
};
