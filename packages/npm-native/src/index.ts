import * as Effect from "effect/Effect";

import type { Inventory, Resolution, Registry } from "@packall/core";
import {
	defaultResolveOptions,
	layerCallbackProgress,
	makeEcosystems,
	Registries,
	resolveLocked,
	packageKey,
} from "@packall/core";
import { npmPlugin } from "@packall/npm/plugin";
import { Plugin } from "@packall/plugin";
import pkgInfo from "../package.json" with { type: "json" };
import type { Input } from "./manager.js";
import { nativeSettings } from "./manager.js";
import { resolveProject } from "./project.js";

export { nativeSettings, ManagerRunner } from "./manager.js";

function stage(
	input: Input & { mode: "bundle" },
	resolution: Resolution,
	registry: Registry.Service,
) {
	return Effect.gen(function* () {
		const rules = npmPlugin.rules(input);
		const payloads: Inventory["payloads"][number][] = [];
		const packages: Inventory["packages"][number][] = [];
		for (const pkg of resolution.packages) {
			const { name, version, reasons, manifest } = pkg;
			const id = packageKey(pkg.ecosystem, name, version);
			const files = [];
			for (const [index, dist] of manifest.dists.entries()) {
				const payloadId = id + "#" + index;
				input.stage(payloadId, yield* registry.download(manifest, dist, pkg.registry));
				payloads.push({
					id: payloadId,
					filename: dist.filename,
					source: { url: dist.tarball },
					advertisedBytes: dist.size,
					hashes: dist.hashes,
					placement: {
						_tag: "Movable",
						treePath: rules.treePath(name, dist),
						flatName: rules.flatFileName(name, version, dist),
					},
				});
				files.push({ payloadId, metadata: rules.manifestEntry(dist) });
			}
			packages.push({ id, name, version, registry: pkg.registry, reasons, files });
		}
		const requests = input.requests.map((request) => {
			const parsed = rules.parseSpec(request.spec);
			const roots =
				input.requests.length === 1
					? resolution.roots
					: resolution.roots.filter(
							(root) =>
								parsed._tag === "Parsed" && parsed.spec.name === root.spec.name,
						);
			return {
				...request,
				targets: roots.flatMap((root) =>
					root.versions.map((version) => ({
						name: root.spec.name,
						version,
						members: root.closures.get(version) ?? [],
					})),
				),
			};
		});
		if (!payloads.length || requests.some((r) => !r.targets.length))
			return yield* Effect.fail(new Error("No registry packages resolved for a request."));
		return {
			registration: input.registration,
			requests,
			packages,
			payloads,
			groups: [],
			supportsManifestV2: false,
			guide: {
				contents: "Original npm registry archives",
				instructions:
					"Import the .tgz files into your offline npm registry, then install from that registry.",
			},
		} satisfies Inventory;
	});
}

const prepareBundle = (input: Input) =>
	Effect.gen(function* () {
		if (input.mode !== "bundle")
			return yield* Effect.fail(new Error("Planning is unsupported."));
		const tree = yield* resolveProject(input).pipe(
			Effect.tapError((error) =>
				Effect.sync(() =>
					input.emit({
						kind: "warning",
						message:
							error instanceof Error && error.name === "Error"
								? error.message
								: "Could not read the project or lockfile.",
					}),
				),
			),
		);
		const registry = yield* npmPlugin.registry(input);
		const resolution = yield* resolveLocked(tree, {
			...defaultResolveOptions,
			registryFallback: input.harness.registryFallback,
			ecosystems: makeEcosystems(npmPlugin.rules(input)),
			resolvesFresh: false,
		}).pipe(Effect.provideService(Registries, { of: () => registry }));
		for (const { message } of resolution.warnings) input.emit({ kind: "warning", message });
		return yield* stage(input, resolution, registry);
	}).pipe(
		Effect.provide(
			layerCallbackProgress((event) => {
				if (event._tag === "Warning")
					input.emit({ kind: "warning", message: event.message });
			}),
		),
		Effect.scoped,
	);

/** Register as experimental with the files report. Provide ManagerRunner to resolve fresh inputs.
 * @since next
 */
export const npmNativePlugin: ReturnType<
	typeof Plugin.make<typeof nativeSettings, Effect.Services<ReturnType<typeof prepareBundle>>>
> = Plugin.make({
	id: "npm-native",
	version: pkgInfo.version,
	description: "Resolve npm archives with an installed package manager.",
	harness: npmPlugin.metadata.harness,
	settings: nativeSettings,
	prepareBundle,
});
