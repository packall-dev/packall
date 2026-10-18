import type { NonEmptyReadonlyArray } from "effect/Array";
import * as Option from "effect/Option";

import type { Edge, PackageDist, PackageManifest, Packument } from "@packall/core";
import type { NpmEdgeMetadata } from "./enums/edge-kind.js";
import { EdgeKind } from "./enums/edge-kind.js";
import { distHashes } from "./integrity.js";
import { tarballFileName } from "./layout.js";
import type { NpmConstraints } from "./platform.js";
import { decodeManifest, decodePackument } from "./schemas/packument.js";

/** An npm tarball: a dist that keeps the two checksums a packument publishes, as written. */
export type NpmDist = PackageDist & {
	/** SRI string, e.g. `sha512-...`. Preferred over `shasum`. */
	readonly integrity?: string | undefined;
	/** Legacy hex sha1. Still the only checksum on very old versions. */
	readonly shasum?: string | undefined;
};

/**
 * A published npm version: its edges carry their kind, it carries its platform
 * constraints, and its one file is an `NpmDist`.
 */
export type NpmManifest = PackageManifest<NpmEdgeMetadata, NpmConstraints> & {
	readonly dists: NonEmptyReadonlyArray<NpmDist>;
};

/** Everything the registry knows about one npm package, with the same metadata. */
export type NpmPackument = Omit<Packument<NpmEdgeMetadata, NpmConstraints>, "versions"> & {
	readonly versions: Readonly<Record<string, NpmManifest>>;
};

type DependencyBlock = Readonly<Record<string, string>> | undefined;

const edgesIn = (
	block: DependencyBlock,
	kind: EdgeKind,
	skip?: (name: string) => boolean,
): ReadonlyArray<Edge<NpmEdgeMetadata>> =>
	Object.entries(block ?? {}).flatMap(([name, requirement]) =>
		skip?.(name) === true
			? []
			: {
					name,
					requirement: requirement.trim(),
					optional: kind === EdgeKind.Optional,
					label: kind,
					metadata: { kind },
				},
	);

/**
 * Narrows a registry response into a `Packument`, or `null` if the envelope
 * itself is unreadable.
 *
 * Versions are decoded one at a time, so a single unusable entry costs only
 * itself. A manifest naming neither itself nor its version inherits both from
 * the envelope that carried it, which every real registry makes redundant and
 * some extensions do not.
 *
 * A version's edges are its `dependencies`, then its `optionalDependencies`,
 * then its `peerDependencies`, each labelled with its kind and carrying it as metadata. A peer
 * that `peerDependenciesMeta` marks optional is no edge: npm installs it for
 * nobody. `os`, `cpu` and `libc` travel as the manifest's metadata.
 *
 * A version's one tarball becomes its only dist, named `<bare>-<version>.tgz`
 * as npm's layout places it under `<name>/-/`. The name never comes from
 * `dist.tarball`: a proxy may point that URL at another path, or at one with
 * no file name in it, and a bundle keeps npm's layout either way. The URL is
 * still what a download fetches.
 *
 * The dist keeps `integrity` and `shasum` as published, and lists as `hashes`
 * the ones a download is checked against: every hash in `integrity`, or
 * `shasum` when there is no `integrity`.
 */
export const parsePackument = (name: string, body: unknown): NpmPackument | null => {
	const decoded = decodePackument(body);
	if (Option.isNone(decoded)) return null;
	const envelope = decoded.value;

	const versions: Record<string, NpmManifest> = {};
	for (const [version, raw] of Object.entries(envelope.versions)) {
		const manifest = decodeManifest(raw);
		if (Option.isNone(manifest)) continue;
		const fields = manifest.value;
		const ownName = fields.name ?? name;
		const ownVersion = fields.version ?? version;
		const optionalPeers = fields.peerDependenciesMeta ?? {};
		versions[version] = {
			name: ownName,
			version: ownVersion,
			edges: [
				...edgesIn(fields.dependencies, EdgeKind.Prod),
				...edgesIn(fields.optionalDependencies, EdgeKind.Optional),
				...edgesIn(
					fields.peerDependencies,
					EdgeKind.Peer,
					(peer) => optionalPeers[peer]?.optional === true,
				),
			],
			metadata: { os: fields.os, cpu: fields.cpu, libc: fields.libc },
			deprecated: fields.deprecated,
			dists: [
				{
					...fields.dist,
					filename: tarballFileName(ownName, ownVersion),
					hashes: distHashes(fields.dist),
				},
			],
		};
	}

	return {
		name: envelope.name ?? name,
		distTags: envelope["dist-tags"] ?? {},
		versions,
	};
};
