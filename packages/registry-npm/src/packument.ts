import * as Option from "effect/Option";

import type { PackageManifest, Packument } from "@packall/core";
import { decodeManifest, decodePackument } from "./schemas/packument.js";

/**
 * Narrows a registry response into a `Packument`, or `null` if the envelope
 * itself is unreadable.
 *
 * Versions are decoded one at a time, so a single unusable entry costs only
 * itself. A manifest naming neither itself nor its version inherits both from
 * the envelope that carried it, which every real registry makes redundant and
 * some extensions do not.
 */
export const parsePackument = (name: string, body: unknown): Packument | null => {
	const decoded = decodePackument(body);
	if (Option.isNone(decoded)) return null;
	const envelope = decoded.value;

	const versions: Record<string, PackageManifest> = {};
	for (const [version, raw] of Object.entries(envelope.versions)) {
		const manifest = decodeManifest(raw);
		if (Option.isNone(manifest)) continue;
		versions[version] = {
			...manifest.value,
			name: manifest.value.name ?? name,
			version: manifest.value.version ?? version,
		};
	}

	return {
		name: envelope.name ?? name,
		distTags: envelope["dist-tags"] ?? {},
		versions,
	};
};
