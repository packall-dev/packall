import * as Arr from "effect/Array";
import type { NonEmptyReadonlyArray } from "effect/Array";

import type { ImportGuideSection } from "./ecosystem/ecosystem.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import { ecosystemOf, formatSpec } from "./ecosystem/ecosystems.js";
import type { VerificationEvidence } from "./integrity.js";
import type { DistHash, PackageDist, PackageManifest } from "./registry.js";
import type { PackageKey, Reason, Resolution } from "./resolve.js";
import { indexPackages, keyOf } from "./resolve.js";

type Request = {
	/** Position in the whole run, including requests for other registrations. */
	readonly id: number;
	readonly spec: string;
	readonly environments?: ReadonlyArray<string>;
	readonly targets: ReadonlyArray<{
		readonly name: string;
		readonly version: string;
		/** Package instance or fixed group IDs, in closure order. */
		readonly members: ReadonlyArray<string>;
	}>;
};

type PackageInstance = {
	readonly id: string;
	readonly name: string;
	readonly version: string;
	readonly registry: string;
	readonly reasons: ReadonlyArray<Reason>;
	readonly environments?: ReadonlyArray<string>;
	readonly files: ReadonlyArray<{
		readonly payloadId: string;
		readonly metadata: Readonly<Record<string, unknown>>;
	}>;
};

type FixedGroup = {
	readonly id: string;
	readonly prefixable: boolean;
	/** Present when the group covers these requests jointly, with no independent targets. */
	readonly requestIds?: NonEmptyReadonlyArray<number>;
	readonly files: NonEmptyReadonlyArray<{
		readonly payloadId: string;
		readonly relativePath: string;
	}>;
};

type Payload = {
	readonly id: string;
	readonly filename: string;
	readonly source: { readonly url: string } | { readonly path: string };
	readonly advertisedBytes?: number;
	readonly hashes: ReadonlyArray<DistHash>;
	readonly placement:
		| { readonly _tag: "Movable"; readonly treePath: string; readonly flatName?: string }
		| { readonly _tag: "Fixed"; readonly groupId: string };
};

export type StagedFile = {
	/** Valid only inside the staging directory's scope. */
	readonly path: string;
	readonly bytes: number;
	readonly verification:
		| Exclude<VerificationEvidence, { _tag: "Mismatch" }>
		| { readonly _tag: "Skipped" };
};

/**
 * One registration's raw evidence. Each request names its package instances
 * or fixed groups through its targets. A group that serves several requests
 * inseparably lists their IDs instead. File references point into `payloads`.
 *
 * URLs and hashes have not been redacted for output. A host must validate
 * membership, paths and staged files before it writes a bundle.
 *
 * @since next
 */
export type Inventory<File extends Payload = Payload> = {
	readonly registration: string;
	readonly requests: ReadonlyArray<Request>;
	readonly packages: ReadonlyArray<PackageInstance>;
	readonly groups: ReadonlyArray<FixedGroup>;
	readonly payloads: ReadonlyArray<File>;
	readonly supportsManifestV2: boolean;
	/** Offline instructions for a manager's files, relative to their own directory. */
	readonly guide?: ImportGuideSection;
};

// Neither a URL nor a filename identifies a file reference within the run.
export const enginePayloadId = (key: PackageKey, index: number) => `${key}#${index}`;

function captureDist(dist: PackageDist): PackageDist {
	const { filename, tarball, hashes, size, unpackedSize, fileCount } = dist;
	const copy = {
		filename,
		tarball,
		size,
		unpackedSize,
		fileCount,
		hashes: Object.freeze(
			hashes.map(({ algorithm, digest, encoding }) =>
				Object.freeze({ algorithm, digest, encoding }),
			),
		),
	};
	// Backend fields such as npm's integrity need not be enumerable.
	for (const key of Reflect.ownKeys(dist)) {
		if (Object.hasOwn(copy, key)) continue;
		const field = Object.getOwnPropertyDescriptor(dist, key);
		if (field) Object.defineProperty(copy, key, field);
	}
	return Object.freeze(copy);
}

function captureManifest({
	name,
	version,
	dists,
	edges,
	metadata,
	deprecated,
	...fields
}: PackageManifest) {
	return Object.freeze({
		...fields,
		name,
		version,
		edges,
		metadata,
		deprecated,
		dists: Object.freeze(Arr.map(dists, captureDist)),
	});
}

// A payload ID contains the distribution's index. Projection, manifest entries
// and downloads must see the same file and checksums at that index.
export function captureDistributions(input: Resolution): Resolution {
	return {
		roots: [...input.roots],
		warnings: input.warnings,
		platformFiles: input.platformFiles,
		packages: input.packages.map((pkg) => ({
			ecosystem: pkg.ecosystem,
			name: pkg.name,
			version: pkg.version,
			registry: pkg.registry,
			reasons: [...pkg.reasons],
			environments: pkg.environments,
			manifest: captureManifest(pkg.manifest),
		})),
	};
}

type EngineEntries = {
	readonly requests: Array<Request>;
	readonly packages: Array<PackageInstance>;
	readonly payloads: Array<Payload>;
};

export const planInventories = (
	resolution: Resolution,
	ecosystems: Ecosystems,
	requestIds?: readonly number[],
): ReadonlyArray<Inventory> => {
	const byRegistration = new Map<string, EngineEntries>();
	const entriesFor = (id: string): EngineEntries => {
		const existing = byRegistration.get(id);
		if (existing !== undefined) return existing;
		const entries: EngineEntries = { requests: [], packages: [], payloads: [] };
		byRegistration.set(id, entries);
		return entries;
	};

	const packagesById = indexPackages(resolution);
	for (const [index, root] of resolution.roots.entries()) {
		const id = requestIds === undefined ? index : requestIds[index];
		if (id === undefined) throw new Error("Missing request ID");
		entriesFor(root.ecosystem).requests.push({
			id,
			spec: formatSpec(root.spec, ecosystems),
			environments: root.environments,
			targets: root.versions.map((version) => {
				const members = root.closures.get(version);
				if (members === undefined) {
					throw new Error(`Missing closure for request ${id} at ${version}`);
				}
				for (const member of members) {
					if (packagesById.get(member)?.ecosystem !== root.ecosystem) {
						throw new Error(`Unknown member ${member} of request ${id} at ${version}`);
					}
				}
				return { name: root.spec.name, version, members };
			}),
		});
	}

	for (const pkg of resolution.packages) {
		const entries = entriesFor(pkg.ecosystem);
		const ecosystem = ecosystemOf(pkg.ecosystem, ecosystems);
		const id = keyOf(pkg);
		const files = pkg.manifest.dists.map((dist, index) => {
			const payloadId = enginePayloadId(id, index);
			entries.payloads.push({
				id: payloadId,
				filename: dist.filename,
				source: { url: dist.tarball },
				advertisedBytes: dist.size,
				hashes: dist.hashes,
				placement: {
					_tag: "Movable",
					treePath: ecosystem.treePath(pkg.name, dist),
					flatName: ecosystem.flatFileName(pkg.name, pkg.version, dist),
				},
			});
			return { payloadId, metadata: ecosystem.manifestEntry(dist) };
		});
		entries.packages.push({
			id,
			name: pkg.name,
			version: pkg.version,
			registry: pkg.registry,
			reasons: pkg.reasons,
			environments: pkg.environments,
			files,
		});
	}

	return [...byRegistration].map(([registration, { requests, packages, payloads }]) => ({
		registration,
		requests,
		packages,
		payloads,
		groups: [],
		supportsManifestV2: true,
	}));
};

type StagedPayload = Payload & { readonly staged: StagedFile };

export const stagedInventory = (
	plan: Inventory,
	staged: ReadonlyMap<string, StagedFile>,
): Inventory<StagedPayload> => {
	const payloads: Array<StagedPayload> = [];
	for (const payload of plan.payloads) {
		const file = staged.get(payload.id);
		if (file === undefined) throw new Error(`Missing staged payload ${payload.id}`);
		payloads.push({ ...payload, staged: file });
	}
	return { ...plan, payloads };
};
