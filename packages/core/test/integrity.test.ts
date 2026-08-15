import { createHash } from "node:crypto";

import { NodeCrypto } from "@effect/platform-node";
import type * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";

import { digestOf, hexDigestOf, parseIntegrity, verify } from "../src/integrity.js";
import { defined } from "./defined.js";

const bytes = new TextEncoder().encode("hello world");
const sha512 = createHash("sha512").update(bytes).digest("base64");
const sha1Hex = createHash("sha1").update(bytes).digest("hex");

/**
 * Runs a digest effect against Node's platform crypto.
 *
 * Deliberately the real implementation rather than a stub: the point of these
 * tests is that what we compute agrees with `node:crypto`, which a fake would
 * assume rather than establish.
 */
const run = <A, E>(effect: Effect.Effect<A, E, Crypto.Crypto>): Promise<A> =>
	Effect.runPromise(Effect.provide(effect, NodeCrypto.layer));

describe("parseIntegrity", () => {
	it("parses a single hash", () => {
		expect(parseIntegrity(`sha512-${sha512}`)).toEqual([
			{ algorithm: "sha512", digest: sha512 },
		]);
	});

	it("parses several space-separated hashes", () => {
		const parsed = parseIntegrity(`sha1-abc sha512-${sha512}`);
		expect(parsed.map((h) => h.algorithm)).toEqual(["sha1", "sha512"]);
	});

	it("ignores algorithms it cannot compute", () => {
		expect(parseIntegrity("md5-abc")).toEqual([]);
	});

	it.each(["", "   ", "notahash", "-abc", "sha512-"])("returns nothing for %s", (input) => {
		expect(parseIntegrity(input)).toEqual([]);
	});
});

describe("verify", () => {
	it("accepts matching SRI", async () => {
		expect(await run(verify(bytes, { integrity: `sha512-${sha512}` }))).toEqual({
			_tag: "Verified",
			using: "sha512",
		});
	});

	it("rejects a mismatch and reports both digests", async () => {
		expect(await run(verify(bytes, { integrity: "sha512-AAAA" }))).toEqual({
			_tag: "Mismatch",
			expected: "sha512-AAAA",
			actual: `sha512-${sha512}`,
		});
	});

	// Old published versions predate SRI entirely.
	it("falls back to shasum", async () => {
		expect(await run(verify(bytes, { shasum: sha1Hex }))).toEqual({
			_tag: "Verified",
			using: "sha1",
		});
		expect((await run(verify(bytes, { shasum: "deadbeef" })))._tag).toBe("Mismatch");
	});

	it("prefers SRI over shasum when both are present", async () => {
		expect(
			await run(verify(bytes, { integrity: `sha512-${sha512}`, shasum: "deadbeef" })),
		).toEqual({
			_tag: "Verified",
			using: "sha512",
		});
	});

	it("checks against the strongest algorithm offered", async () => {
		const sha256 = createHash("sha256").update(bytes).digest("base64");
		expect(
			await run(verify(bytes, { integrity: `sha256-${sha256} sha512-${sha512}` })),
		).toEqual({
			_tag: "Verified",
			using: "sha512",
		});
	});

	// Reported rather than silently treated as a pass — the caller decides.
	it("reports the absence of any checksum", async () => {
		expect((await run(verify(bytes, {})))._tag).toBe("Unverifiable");
		expect((await run(verify(bytes, { integrity: "" })))._tag).toBe("Unverifiable");
		expect((await run(verify(bytes, { integrity: "md5-abc" })))._tag).toBe("Unverifiable");
	});

	it("detects a single flipped byte", async () => {
		const tampered = new Uint8Array(bytes);
		tampered[0] = defined(tampered[0]) ^ 0x01;
		expect((await run(verify(tampered, { integrity: `sha512-${sha512}` })))._tag).toBe(
			"Mismatch",
		);
	});
});

describe("digest helpers", () => {
	it("matches node:crypto", async () => {
		expect(await run(digestOf(bytes, "sha512"))).toBe(sha512);
		expect(await run(hexDigestOf(bytes, "sha1"))).toBe(sha1Hex);
	});
});
