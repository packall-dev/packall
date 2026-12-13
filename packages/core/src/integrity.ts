import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";

import { HashEncoding } from "./enums/hash-encoding.js";
import type { DistHash } from "./registry.js";

/**
 * The digests this module computes, mapped to the `Digest` algorithm of each.
 *
 * Doubles as the supported-algorithm list: a hash whose algorithm is not a key
 * here is one we cannot check.
 */
const digestAlgorithmByName = {
	sha512: Digest.sha512,
	sha384: Digest.sha384,
	sha256: Digest.sha256,
	sha1: Digest.sha1,
} as const satisfies Record<string, Digest.Algorithm>;

/** An algorithm this module can verify against. */
export type IntegrityAlgorithm = keyof typeof digestAlgorithmByName;

const isSupported = (algorithm: string): algorithm is IntegrityAlgorithm =>
	Object.hasOwn(digestAlgorithmByName, algorithm);

export const hasSupportedHash = (hashes: ReadonlyArray<DistHash>): boolean =>
	hashes.some(({ algorithm }) => isSupported(algorithm));

/** Computes the base64 digest of some bytes under one algorithm. */
export const digestOf = (
	data: Uint8Array,
	algorithm: IntegrityAlgorithm,
): Effect.Effect<string, never, Digest.Digest> =>
	Digest.Digest.use((digest) =>
		Effect.map(digest.digest(digestAlgorithmByName[algorithm], data), Base64.encode),
	);

/** Computes the lower-case hex digest of some bytes under one algorithm. */
export const hexDigestOf = (
	data: Uint8Array,
	algorithm: IntegrityAlgorithm,
): Effect.Effect<string, never, Digest.Digest> =>
	Digest.Digest.use((digest) => digest.digestHex(digestAlgorithmByName[algorithm], data));

/** Result of checking a download. */
export type VerificationResult =
	/** Verified against at least one checksum. */
	| { readonly _tag: "Verified"; readonly using: string }
	/** The registry advertised no checksum we could use. */
	| { readonly _tag: "Unverifiable"; readonly reason: string }
	/** A checksum was present and did not match. */
	| { readonly _tag: "Mismatch"; readonly expected: string; readonly actual: string };

/**
 * Constant-time comparison of two digest strings.
 *
 * Written by hand rather than with `node:crypto`'s `timingSafeEqual`, which
 * needs `Buffer` and would pin this module to Node. Both digests here are
 * public knowledge, so the timing property is close to theatre — but it costs
 * four lines, and the alternative is explaining in a review why it was dropped.
 */
const digestsEqual = (a: string, b: string): boolean => {
	if (a.length !== b.length) return false;
	let difference = 0;
	for (let index = 0; index < a.length; index++) {
		difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
	}
	return difference === 0;
};

const formatHash = (hash: DistHash): string => `${hash.algorithm}-${hash.digest}`;

/** The strongest hash whose algorithm this module computes, the first of them on a tie. */
const strongest = (
	hashes: ReadonlyArray<DistHash>,
): (DistHash & { readonly algorithm: IntegrityAlgorithm }) | undefined => {
	let best: (DistHash & { readonly algorithm: IntegrityAlgorithm }) | undefined;
	for (const { algorithm, digest, encoding } of hashes) {
		if (!isSupported(algorithm)) continue;
		if (
			best === undefined ||
			strengthByAlgorithm[algorithm] > strengthByAlgorithm[best.algorithm]
		) {
			best = { algorithm, digest, encoding };
		}
	}
	return best;
};

/**
 * Checks bytes against the checksums a registry published for them.
 *
 * Only the strongest hash is computed, so a mismatch is reported against the
 * best one present. A hex digest matches in either case, and a base64 one
 * exactly. No hash, or none under an algorithm this module computes, is
 * reported as `Unverifiable` rather than silently treated as a pass — the
 * caller decides whether to tolerate it.
 */
export const verify = (
	data: Uint8Array,
	hashes: ReadonlyArray<DistHash>,
): Effect.Effect<VerificationResult, never, Digest.Digest> =>
	Effect.map(verifyWithEvidence(data, hashes), (result) =>
		result._tag === "Verified"
			? { _tag: "Verified", using: result.computed.algorithm }
			: result,
	);

export type VerificationEvidence =
	| Exclude<VerificationResult, { _tag: "Verified" }>
	| { readonly _tag: "Verified"; readonly expected: DistHash; readonly computed: DistHash };

export const verifyWithEvidence = (
	data: Uint8Array,
	hashes: ReadonlyArray<DistHash>,
): Effect.Effect<VerificationEvidence, never, Digest.Digest> =>
	Effect.gen(function* () {
		if (hashes.length === 0) {
			return { _tag: "Unverifiable", reason: "no checksum supplied for verification" };
		}

		const best = strongest(hashes);
		if (best === undefined) {
			return {
				_tag: "Unverifiable",
				reason: `no supported algorithm in "${hashes.map(formatHash).join(" ")}"`,
			};
		}

		const hex = best.encoding === HashEncoding.Hex;
		const actual = hex
			? yield* hexDigestOf(data, best.algorithm)
			: yield* digestOf(data, best.algorithm);

		return digestsEqual(actual, hex ? best.digest.toLowerCase() : best.digest)
			? { _tag: "Verified", expected: best, computed: { ...best, digest: actual } }
			: {
					_tag: "Mismatch",
					expected: formatHash(best),
					actual: `${best.algorithm}-${actual}`,
				};
	});

const strengthByAlgorithm = {
	sha512: 4,
	sha384: 3,
	sha256: 2,
	sha1: 1,
} as const satisfies Record<IntegrityAlgorithm, number>;
