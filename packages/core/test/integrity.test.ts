import { createHash } from "node:crypto";

import { NodeCrypto } from "@effect/platform-node";
import type * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";

import { HashEncoding } from "../src/enums/hash-encoding.js";
import { IntegrityError } from "../src/errors.js";
import { digestOf, hexDigestOf, verify } from "../src/integrity.js";
import type { DistHash } from "../src/registry.js";
import { defined } from "./defined.js";

const bytes = new TextEncoder().encode("hello world");

const base64 = (algorithm: string): DistHash => ({
	algorithm,
	digest: createHash(algorithm).update(bytes).digest("base64"),
	encoding: HashEncoding.Base64,
});

const hex = (algorithm: string): DistHash => ({
	algorithm,
	digest: createHash(algorithm).update(bytes).digest("hex"),
	encoding: HashEncoding.Hex,
});

/**
 * Runs a digest effect against Node's platform crypto.
 *
 * Deliberately the real implementation rather than a stub: the point of these
 * tests is that what we compute agrees with `node:crypto`, which a fake would
 * assume rather than establish.
 */
const run = <A, E>(effect: Effect.Effect<A, E, Digest.Digest>): Promise<A> =>
	Effect.runPromise(Effect.provide(effect, NodeCrypto.layerDigest));

describe("verify", () => {
	it.each([
		["sha512", base64("sha512")],
		["sha384", base64("sha384")],
		["sha256", hex("sha256")],
		["sha1", hex("sha1")],
	])("accepts a matching %s digest in its own encoding", async (algorithm, hash) => {
		expect(await run(verify(bytes, [hash]))).toEqual({ _tag: "Verified", using: algorithm });
	});

	it("matches a hex digest in either case, and a base64 one exactly", async () => {
		const upper = { ...hex("sha256"), digest: hex("sha256").digest.toUpperCase() };
		const swapped = { ...base64("sha512"), digest: base64("sha512").digest.toUpperCase() };

		expect.soft((await run(verify(bytes, [upper])))._tag).toBe("Verified");
		expect.soft((await run(verify(bytes, [swapped])))._tag).toBe("Mismatch");
	});

	it("rejects a mismatch and reports both digests in the hash's encoding", async () => {
		expect
			.soft(
				await run(
					verify(bytes, [
						{ algorithm: "sha512", digest: "AAAA", encoding: HashEncoding.Base64 },
					]),
				),
			)
			.toEqual({
				_tag: "Mismatch",
				expected: "sha512-AAAA",
				actual: `sha512-${base64("sha512").digest}`,
			});
		expect
			.soft(
				await run(
					verify(bytes, [
						{ algorithm: "sha256", digest: "DEADBEEF", encoding: HashEncoding.Hex },
					]),
				),
			)
			.toEqual({
				_tag: "Mismatch",
				expected: "sha256-DEADBEEF",
				actual: `sha256-${hex("sha256").digest}`,
			});
	});

	it("compares and retains the original digest even when the message replaces controls", async () => {
		const hash = hex("sha256");
		const digest = hash.digest + "\u001b";
		const result = await run(verify(bytes, [{ ...hash, digest }]));
		if (result._tag !== "Mismatch") throw new Error("Expected a mismatch");

		const error = new IntegrityError("demo", "1", result.expected, result.actual);
		expect(error.expected).toBe(`sha256-${digest}`);
		expect(error.actual).toBe(`sha256-${hash.digest}`);
		expect(error.message).toContain(
			`  expected: sha256-${hash.digest}\ufffd\n  actual:   ${error.actual}\n`,
		);
	});

	it("checks only the strongest algorithm offered, wherever it is listed", async () => {
		const wrong = { ...base64("sha512"), digest: "AAAA" };

		expect
			.soft(await run(verify(bytes, [hex("sha1"), base64("sha512"), hex("sha256")])))
			.toEqual({ _tag: "Verified", using: "sha512" });
		expect.soft((await run(verify(bytes, [hex("sha1"), wrong])))._tag).toBe("Mismatch");
		expect
			.soft(await run(verify(bytes, [{ ...hex("sha1"), digest: "00" }, base64("sha512")])))
			.toEqual({ _tag: "Verified", using: "sha512" });
	});

	it("checks the first of two hashes under one algorithm", async () => {
		const wrong = { ...base64("sha512"), digest: "AAAA" };

		expect.soft((await run(verify(bytes, [base64("sha512"), wrong])))._tag).toBe("Verified");
		expect.soft((await run(verify(bytes, [wrong, base64("sha512")])))._tag).toBe("Mismatch");
	});

	it("skips an algorithm it cannot compute when it can compute another", async () => {
		const md5 = { algorithm: "md5", digest: "abc", encoding: HashEncoding.Base64 };
		expect(await run(verify(bytes, [md5, hex("sha1")]))).toEqual({
			_tag: "Verified",
			using: "sha1",
		});
	});

	// Reported rather than silently treated as a pass — the caller decides.
	it("reports the absence of any checksum it can use", async () => {
		expect.soft(await run(verify(bytes, []))).toEqual({
			_tag: "Unverifiable",
			reason: "no checksum supplied for verification",
		});
		expect
			.soft(
				await run(
					verify(bytes, [
						{ algorithm: "md5", digest: "abc", encoding: HashEncoding.Base64 },
						{ algorithm: "blake2b", digest: "def", encoding: HashEncoding.Hex },
					]),
				),
			)
			.toEqual({
				_tag: "Unverifiable",
				reason: 'no supported algorithm in "md5-abc blake2b-def"',
			});
	});

	it("detects a single flipped byte", async () => {
		const tampered = new Uint8Array(bytes);
		tampered[0] = defined(tampered[0]) ^ 0x01;
		expect((await run(verify(tampered, [base64("sha512")])))._tag).toBe("Mismatch");
	});
});

describe("digest helpers", () => {
	it("matches node:crypto", async () => {
		expect.soft(await run(digestOf(bytes, "sha512"))).toBe(base64("sha512").digest);
		expect.soft(await run(hexDigestOf(bytes, "sha1"))).toBe(hex("sha1").digest);
	});
});
