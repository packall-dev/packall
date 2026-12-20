import * as Schema from "effect/Schema";

import type { LockedTree } from "@packall/core";
import { NpmEcosystem } from "@packall/npm";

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

function edges(
	entry: { readonly dependencies?: Readonly<Record<string, string>> | undefined },
	specs?: typeof pins.Type,
) {
	return Object.entries(entry.dependencies ?? {}).map(([name, version]) => {
		const kind = specs?.optionalDependencies?.[name]
			? "optional"
			: specs?.dependencies?.[name]
				? "prod"
				: specs?.devDependencies?.[name]
					? "dev"
					: specs?.peerDependencies?.[name]
						? "peer"
						: "prod";
		return {
			name,
			version,
			requirement: version,
			optional: kind === "optional",
			label: kind,
			metadata: { kind },
		};
	});
}
export function parseUpm(path: string, text: string): LockedTree {
	const lock = decode(text);
	if (lock.workspaces !== undefined) throw new Error("UPM workspace locks are unsupported.");
	const npm = new NpmEcosystem();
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
					dependencies: edges(entry),
				},
			] as const;
		}),
	);
	return {
		path,
		format: "upm",
		lockfileVersion: "1",
		roots: edges(lock.root, lock.root.specs),
		packages,
		warnings: [],
		incomplete: [],
	};
}
