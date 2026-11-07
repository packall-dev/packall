import { createHash } from "node:crypto";

import { NodeCrypto } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";

import type { VerificationResult } from "@packall/core";
import { HashEncoding, verifyIntegrity } from "@packall/core";
import { distHashes, parseIntegrity } from "../src/integrity.js";
import { defined } from "./defined.js";

const bytes = new TextEncoder().encode("hello world");
const sha512 = createHash("sha512").update(bytes).digest("base64");
const sha1Hex = createHash("sha1").update(bytes).digest("hex");

/** Checks bytes against an npm dist the way a download does, with Node's own crypto. */
const verify = (
	data: Uint8Array,
	dist: { readonly integrity?: string; readonly shasum?: string },
): Promise<VerificationResult> =>
	Effect.runPromise(
		Effect.provide(verifyIntegrity(data, distHashes(dist)), NodeCrypto.layerDigest),
	);

describe("parseIntegrity", () => {
	it("parses a single hash", () => {
		expect(parseIntegrity(`sha512-${sha512}`)).toEqual([
			{ algorithm: "sha512", digest: sha512, encoding: HashEncoding.Base64 },
		]);
	});

	it("parses several space-separated hashes", () => {
		const parsed = parseIntegrity(`sha1-abc sha512-${sha512}`);
		expect(parsed.map((h) => h.algorithm)).toEqual(["sha1", "sha512"]);
	});

	it("keeps an algorithm the engine cannot compute", () => {
		expect(parseIntegrity("md5-abc")).toEqual([
			{ algorithm: "md5", digest: "abc", encoding: HashEncoding.Base64 },
		]);
	});

	it.each(["", "   ", "notahash", "-abc", "sha512-"])("returns nothing for %s", (input) => {
		expect(parseIntegrity(input)).toEqual([]);
	});
});

describe("distHashes", () => {
	it("lists shasum as a hex sha1 when there is no integrity", () => {
		expect(distHashes({ shasum: sha1Hex })).toEqual([
			{ algorithm: "sha1", digest: sha1Hex, encoding: HashEncoding.Hex },
		]);
	});

	it("leaves shasum out when integrity is set, even to nothing usable", () => {
		expect
			.soft(distHashes({ integrity: `sha512-${sha512}`, shasum: sha1Hex }))
			.toEqual([{ algorithm: "sha512", digest: sha512, encoding: HashEncoding.Base64 }]);
		expect.soft(distHashes({ integrity: "notahash", shasum: sha1Hex })).toEqual([]);
	});

	it.each([{}, { integrity: "" }, { shasum: "" }])("lists nothing for %j", (dist) => {
		expect(distHashes(dist)).toEqual([]);
	});
});

describe("verifying an npm dist", () => {
	it("accepts matching SRI", async () => {
		expect(await verify(bytes, { integrity: `sha512-${sha512}` })).toEqual({
			_tag: "Verified",
			using: "sha512",
		});
	});

	it("rejects a mismatch and reports both digests", async () => {
		expect(await verify(bytes, { integrity: "sha512-AAAA" })).toEqual({
			_tag: "Mismatch",
			expected: "sha512-AAAA",
			actual: `sha512-${sha512}`,
		});
	});

	// Old published versions predate SRI entirely.
	it("falls back to shasum", async () => {
		expect.soft(await verify(bytes, { shasum: sha1Hex })).toEqual({
			_tag: "Verified",
			using: "sha1",
		});
		expect.soft(await verify(bytes, { shasum: sha1Hex.toUpperCase() })).toEqual({
			_tag: "Verified",
			using: "sha1",
		});
		expect.soft(await verify(bytes, { shasum: "deadbeef" })).toEqual({
			_tag: "Mismatch",
			expected: "sha1-deadbeef",
			actual: `sha1-${sha1Hex}`,
		});
	});

	it("prefers SRI over shasum when both are present", async () => {
		expect(await verify(bytes, { integrity: `sha512-${sha512}`, shasum: "deadbeef" })).toEqual({
			_tag: "Verified",
			using: "sha512",
		});
	});

	it("checks against the strongest algorithm offered", async () => {
		const sha256 = createHash("sha256").update(bytes).digest("base64");
		expect(await verify(bytes, { integrity: `sha256-${sha256} sha512-${sha512}` })).toEqual({
			_tag: "Verified",
			using: "sha512",
		});
	});

	// Reported rather than silently treated as a pass — the caller decides.
	it("reports the absence of any checksum", async () => {
		expect.soft(await verify(bytes, {})).toEqual({
			_tag: "Unverifiable",
			reason: "no checksum supplied for verification",
		});
		expect.soft((await verify(bytes, { integrity: "" }))._tag).toBe("Unverifiable");
		expect.soft(await verify(bytes, { integrity: "md5-abc" })).toEqual({
			_tag: "Unverifiable",
			reason: 'no supported algorithm in "md5-abc"',
		});
	});

	it("detects a single flipped byte", async () => {
		const tampered = new Uint8Array(bytes);
		tampered[0] = defined(tampered[0]) ^ 0x01;
		expect((await verify(tampered, { integrity: `sha512-${sha512}` }))._tag).toBe("Mismatch");
	});
});
