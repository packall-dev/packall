import type { DistHash } from "@packall/core";
import { HashEncoding } from "@packall/core";

/**
 * Parses an SRI string such as `sha512-abc...==` into one hash for each
 * token, in the order written.
 *
 * npm permits several space-separated hashes. A token with no algorithm or no
 * digest is dropped. One under an algorithm the engine cannot compute is kept,
 * so the engine can say which it was offered.
 */
export const parseIntegrity = (integrity: string): ReadonlyArray<DistHash> => {
	const hashes: Array<DistHash> = [];
	for (const token of integrity.trim().split(/\s+/)) {
		if (token.length === 0) continue;
		const dash = token.indexOf("-");
		if (dash <= 0) continue;
		const algorithm = token.slice(0, dash).toLowerCase();
		const digest = token.slice(dash + 1);
		if (digest.length === 0) continue;
		hashes.push({ algorithm, digest, encoding: HashEncoding.Base64 });
	}
	return hashes;
};

/**
 * The checksums a download of an npm tarball is checked against.
 *
 * SRI is preferred; `shasum` is the fallback for versions published before
 * integrity strings existed, and is left out whenever `integrity` is set. A
 * dist with neither has none.
 */
export const distHashes = (dist: {
	readonly integrity?: string | undefined;
	readonly shasum?: string | undefined;
}): ReadonlyArray<DistHash> => {
	if (dist.integrity !== undefined && dist.integrity.length > 0) {
		return parseIntegrity(dist.integrity);
	}
	if (dist.shasum !== undefined && dist.shasum.length > 0) {
		return [{ algorithm: "sha1", digest: dist.shasum, encoding: HashEncoding.Hex }];
	}
	return [];
};
