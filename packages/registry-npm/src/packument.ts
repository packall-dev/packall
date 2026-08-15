/**
 * Narrowing a registry response into `@packall/core`'s `Packument`.
 *
 * The shapes live in `schemas/packument.ts`; what is left here is the reading
 * of them — which is where the two decisions that are not about shape sit:
 * versions are decoded one at a time so a single unusable entry costs only
 * itself, and a manifest that names neither itself nor its version inherits
 * both from the envelope that carried it.
 */

import * as Option from "effect/Option";

import type { PackageManifest, Packument } from "@packall/core";
import { decodeManifest, decodePackument } from "./schemas/packument.js";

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
