import * as Schema from "effect/Schema";

import type { LockedTree } from "@packall/core";
import { lockedKey } from "@packall/core";
import type { NpmEdgeMetadata } from "@packall/npm";
import { LockedRootKind, NpmEcosystem } from "@packall/npm";

const versions = Schema.optional(Schema.Record(Schema.String, Schema.String));
const pins = Schema.Struct({
	dependencies: versions,
	devDependencies: versions,
	optionalDependencies: versions,
	peerDependencies: versions,
});
const decode = Schema.decodeUnknownSync(
	Schema.fromJsonString(
		Schema.Struct({
			lockfileVersion: Schema.Literal(1),
			root: Schema.Struct({ dependencies: versions, specs: Schema.optional(pins) }),
			workspaces: Schema.optional(Schema.Unknown),
			packages: Schema.Record(Schema.String, pins),
		}),
	),
);

function kindOf(name: string, specs: typeof pins.Type = {}) {
	if (Object.hasOwn(specs.optionalDependencies ?? {}, name)) return LockedRootKind.Optional;
	if (Object.hasOwn(specs.dependencies ?? {}, name)) return LockedRootKind.Prod;
	if (Object.hasOwn(specs.devDependencies ?? {}, name)) return LockedRootKind.Dev;
	if (Object.hasOwn(specs.peerDependencies ?? {}, name)) return LockedRootKind.Peer;
	return LockedRootKind.Prod;
}

function edges(
	entry: typeof pins.Type,
	packages: ReadonlySet<string>,
	incomplete: Set<string>,
	specs?: typeof pins.Type,
) {
	const result = [];
	for (const field of ["dependencies", "optionalDependencies"] as const) {
		for (const [name, version] of Object.entries(entry[field] ?? {})) {
			const kind =
				field === "optionalDependencies" ? LockedRootKind.Optional : kindOf(name, specs);
			const key = lockedKey(name, version);
			if (!packages.has(key)) {
				if (kind !== LockedRootKind.Optional) incomplete.add(key);
				continue;
			}
			result.push({
				name,
				version,
				requirement: version,
				optional: kind === LockedRootKind.Optional,
				label: kind,
				metadata: { kind },
			});
		}
	}
	return result;
}

export function parseUpm(path: string, text: string): LockedTree<NpmEdgeMetadata> {
	const lock = decode(text);
	if (lock.workspaces !== undefined) throw new Error("UPM workspace locks are unsupported.");
	const npm = new NpmEcosystem();
	const keys = new Set(Object.keys(lock.packages));
	const incomplete = new Set<string>();
	const { specs, dependencies } = lock.root;
	for (const name of Object.keys({ ...specs?.dependencies, ...specs?.devDependencies })) {
		if (
			!Object.hasOwn(dependencies ?? {}, name) &&
			kindOf(name, specs) !== LockedRootKind.Optional
		)
			incomplete.add(name);
	}
	const roots = edges(lock.root, keys, incomplete, specs);
	const packages = new Map(
		Object.entries(lock.packages).map(([key, entry]) => {
			const parsed = npm.parseSpec(key);
			if (parsed._tag !== "Parsed" || parsed.spec.selector._tag !== "Exact")
				throw new Error("Expected a registry pin in upm.lock");
			return [
				key,
				{
					name: parsed.spec.name,
					version: parsed.spec.selector.version,
					dependencies: edges(entry, keys, incomplete),
				},
			] as const;
		}),
	);
	return {
		path,
		format: "upm",
		lockfileVersion: "1",
		roots,
		packages,
		warnings: [],
		incomplete: [...incomplete],
	};
}
