import * as Option from "effect/Option";

import type { PackageManifest, Packument } from "@packall/core";
import { tarballFileName } from "@packall/core";
import { decodeManifest, decodePackument } from "./schemas/packument.js";

/**
 * Narrows a registry response into a `Packument`, or `null` if the envelope
 * itself is unreadable.
 *
 * Versions are decoded one at a time, so a single unusable entry costs only
 * itself. A manifest naming neither itself nor its version inherits both from
 * the envelope that carried it, which every real registry makes redundant and
 * some extensions do not.
 *
 * A version's one tarball becomes its only dist, named the way the registry
 * serves it under `<name>/-/`.
 */
export const parsePackument = (name: string, body: unknown): Packument | null => {
	const decoded = decodePackument(body);
	if (Option.isNone(decoded)) return null;
	const envelope = decoded.value;

	const versions: Record<string, PackageManifest> = {};
	for (const [version, raw] of Object.entries(envelope.versions)) {
		const manifest = decodeManifest(raw);
		if (Option.isNone(manifest)) continue;
		const { dist, ...fields } = manifest.value;
		const ownName = fields.name ?? name;
		const ownVersion = fields.version ?? version;
		versions[version] = {
			...fields,
			name: ownName,
			version: ownVersion,
			dists: [{ ...dist, filename: tarballFileName(ownName, ownVersion) }],
		};
	}

	return {
		name: envelope.name ?? name,
		distTags: envelope["dist-tags"] ?? {},
		versions,
	};
};
