import * as Effect from "effect/Effect";
import { YAMLParseError } from "yaml";

import type { Inventory, LockedTree, Resolution, Registry } from "@packall/core";
import {
	defaultBundleOptions,
	defaultResolveOptions,
	layerCallbackProgress,
	LockfileError,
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

const payloadIdOf = (pkg: Resolution["packages"][number], index: number) =>
	packageKey(pkg.ecosystem, pkg.name, pkg.version) + "#" + index;

function stage(
	input: Input & { mode: "bundle" },
	resolution: Resolution,
	registry: Registry.Service,
) {
	return Effect.gen(function* () {
		const rules = npmPlugin.rules(input);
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
		const packages = resolution.packages.map((pkg) => {
			const { name, version, reasons, manifest } = pkg;
			const id = packageKey(pkg.ecosystem, name, version);
			const files = manifest.dists.map((dist, index) => ({
				payloadId: payloadIdOf(pkg, index),
				metadata: rules.manifestEntry(dist),
			}));
			return { id, name, version, registry: pkg.registry, reasons, files };
		});
		const files = resolution.packages.flatMap((pkg) =>
			pkg.manifest.dists.map((dist, index) => ({
				pkg,
				dist,
				payloadId: payloadIdOf(pkg, index),
			})),
		);
		if (!files.length || requests.some((r) => !r.targets.length))
			return yield* Effect.fail(new Error("No registry packages resolved for a request."));
		yield* Effect.forEach(
			files,
			({ pkg, dist, payloadId }) =>
				Effect.map(registry.download(pkg.manifest, dist, pkg.registry), (bytes) =>
					input.stage(payloadId, bytes),
				),
			{ concurrency: defaultBundleOptions.concurrency, discard: true },
		);
		const payloads = files.map(({ pkg, dist, payloadId }) => ({
			id: payloadId,
			filename: dist.filename,
			source: { url: dist.tarball },
			advertisedBytes: dist.size,
			hashes: dist.hashes,
			placement: {
				_tag: "Movable" as const,
				treePath: rules.treePath(pkg.name, dist),
				flatName: rules.flatFileName(pkg.name, pkg.version, dist),
			},
		}));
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

const bundleTree = (input: Input & { mode: "bundle" }, tree: LockedTree) =>
	Effect.gen(function* () {
		const registry = yield* npmPlugin.registry(input);
		const resolution = yield* resolveLocked(tree, {
			...defaultResolveOptions,
			registryFallback: input.harness.registryFallback,
			ecosystems: makeEcosystems(npmPlugin.rules(input)),
			resolvesFresh: false,
		}).pipe(Effect.provideService(Registries, { of: () => registry }));
		for (const { message } of resolution.warnings) input.emit({ kind: "warning", message });
		return yield* stage(input, resolution, registry);
	});

// The host redacts a whole notice that contains a URL, so each line is a notice of its own.
const warn = (input: Input, message: string) =>
	Effect.sync(() => {
		for (const line of message.split("\n"))
			if (line.trim()) input.emit({ kind: "warning", message: line.trimEnd() });
	});

// A parser's message can quote the file's contents, so only its position is reported.
function explainLockfile(error: LockfileError) {
	if (error.cause === undefined) return error.message.split("\n")[0] ?? "";
	const start = error.cause instanceof YAMLParseError ? error.cause.linePos?.[0] : undefined;
	const position = start ? ` at line ${start.line}, column ${start.col}` : "";
	return `Lockfile ${error.path}: syntax error${position}.`;
}

function explain(error: unknown) {
	if (error instanceof LockfileError) return explainLockfile(error);
	if (error instanceof Error && error.name === "Error") return error.message;
	return "Could not read the project or lockfile.";
}

const prepareBundle = (input: Input) =>
	Effect.gen(function* () {
		if (input.mode !== "bundle")
			return yield* Effect.fail(new Error("Planning is unsupported."));
		const tree = yield* resolveProject(input).pipe(
			Effect.tapError((error) => warn(input, explain(error))),
		);
		return yield* bundleTree(input, tree).pipe(
			Effect.tapError((error) => warn(input, error.message)),
		);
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
