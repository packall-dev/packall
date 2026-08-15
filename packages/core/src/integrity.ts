/**
 * Checksum verification for downloaded tarballs.
 *
 * A failed check discards the download rather than warning and carrying on —
 * see `notes/requirements.md` § FR-9 for why that strictness is a requirement
 * rather than a preference.
 *
 * Built on Effect's `Crypto` service rather than `node:crypto` directly. The
 * four digests `Crypto` offers — SHA-1, SHA-256, SHA-384, SHA-512 — are exactly
 * the four npm publishes, so nothing is given up, and the same verification
 * then runs unchanged against WebCrypto in a browser. Parsing stays here
 * because the subset of Subresource Integrity npm actually emits is small and
 * entirely mechanical; `ssri` would be a dependency for a regex.
 */
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Encoding from "effect/Encoding";
import type { PlatformError } from "effect/PlatformError";

/**
 * The digests npm publishes, mapped to what `Crypto.digest` calls them.
 *
 * Doubles as the supported-algorithm list: an SRI token whose algorithm is not
 * a key here is one we cannot check, and is dropped during parsing.
 */
const digestAlgorithmByName = {
	sha512: "SHA-512",
	sha384: "SHA-384",
	sha256: "SHA-256",
	sha1: "SHA-1",
} as const satisfies Record<string, Crypto.DigestAlgorithm>;

/** An algorithm this module can verify against. */
export type IntegrityAlgorithm = keyof typeof digestAlgorithmByName;

const isSupported = (algorithm: string): algorithm is IntegrityAlgorithm =>
	Object.hasOwn(digestAlgorithmByName, algorithm);

/** One parsed SRI hash. */
export type IntegrityHash = {
	readonly algorithm: IntegrityAlgorithm;
	/** Base64 digest, exactly as written in the SRI string. */
	readonly digest: string;
};

/**
 * Parses an SRI string such as `sha512-abc...==`.
 *
 * npm permits several space-separated hashes; we keep every one we can verify
 * and ignore algorithms we cannot.
 */
export const parseIntegrity = (integrity: string): ReadonlyArray<IntegrityHash> => {
	const hashes: Array<IntegrityHash> = [];
	for (const token of integrity.trim().split(/\s+/)) {
		if (token.length === 0) continue;
		const dash = token.indexOf("-");
		if (dash <= 0) continue;
		const algorithm = token.slice(0, dash).toLowerCase();
		const digest = token.slice(dash + 1);
		if (!isSupported(algorithm) || digest.length === 0) continue;
		hashes.push({ algorithm, digest });
	}
	return hashes;
};

const digestBytes = (
	data: Uint8Array,
	algorithm: IntegrityAlgorithm,
): Effect.Effect<Uint8Array, PlatformError, Crypto.Crypto> =>
	Effect.gen(function* () {
		const crypto = yield* Crypto.Crypto;
		return yield* crypto.digest(digestAlgorithmByName[algorithm], data);
	});

/** Computes the base64 digest of some bytes under one algorithm. */
export const digestOf = (
	data: Uint8Array,
	algorithm: IntegrityAlgorithm,
): Effect.Effect<string, PlatformError, Crypto.Crypto> =>
	Effect.map(digestBytes(data, algorithm), Encoding.encodeBase64);

/** Computes the hex digest of some bytes — the form legacy `shasum` uses. */
export const hexDigestOf = (
	data: Uint8Array,
	algorithm: IntegrityAlgorithm,
): Effect.Effect<string, PlatformError, Crypto.Crypto> =>
	Effect.map(digestBytes(data, algorithm), Encoding.encodeHex);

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

/**
 * Checks bytes against whichever checksums the registry supplied.
 *
 * SRI is preferred; `shasum` is the fallback for versions published before
 * integrity strings existed. If the registry gave us neither, that is reported
 * as `Unverifiable` rather than silently treated as a pass — the caller decides
 * whether to tolerate it.
 */
export const verify = (
	data: Uint8Array,
	dist: { readonly integrity?: string | undefined; readonly shasum?: string | undefined },
): Effect.Effect<VerificationResult, PlatformError, Crypto.Crypto> =>
	Effect.gen(function* () {
		if (dist.integrity !== undefined && dist.integrity.length > 0) {
			// Strongest first, so a mismatch is reported against the best hash present.
			const [best] = parseIntegrity(dist.integrity).toSorted(
				(a, b) => strengthByAlgorithm[b.algorithm] - strengthByAlgorithm[a.algorithm],
			);
			if (best === undefined) {
				return {
					_tag: "Unverifiable",
					reason: `no supported algorithm in "${dist.integrity}"`,
				};
			}

			const actual = yield* digestOf(data, best.algorithm);
			return digestsEqual(actual, best.digest)
				? { _tag: "Verified", using: best.algorithm }
				: {
						_tag: "Mismatch",
						expected: `${best.algorithm}-${best.digest}`,
						actual: `${best.algorithm}-${actual}`,
					};
		}

		if (dist.shasum !== undefined && dist.shasum.length > 0) {
			const actual = yield* hexDigestOf(data, "sha1");
			return digestsEqual(actual.toLowerCase(), dist.shasum.toLowerCase())
				? { _tag: "Verified", using: "sha1" }
				: { _tag: "Mismatch", expected: `sha1-${dist.shasum}`, actual: `sha1-${actual}` };
		}

		return { _tag: "Unverifiable", reason: "registry advertised no integrity or shasum" };
	});

const strengthByAlgorithm = {
	sha512: 4,
	sha384: 3,
	sha256: 2,
	sha1: 1,
} as const satisfies Record<IntegrityAlgorithm, number>;
