import { randomBytes } from "node:crypto";
import { constants, gzipSync } from "node:zlib";

import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { describe, expect, it } from "vitest";

import type { PackageManifest } from "@packall/core";
import { allPlatforms } from "@packall/core";
import { NpmEcosystem } from "../src/ecosystem.js";
import type { NpmManifest } from "../src/packument.js";
import { make } from "../src/registry.js";
import { tarballSizeBound } from "../src/tarball-size.js";

const REGISTRY = "https://registry.test/";
const TARBALL = `${REGISTRY}@esbuild/linux-x64/-/linux-x64-0.28.2.tgz`;

const manifest: PackageManifest = {
	name: "@esbuild/linux-x64",
	version: "0.28.2",
	edges: [],
	metadata: {},
	dists: [{ tarball: TARBALL, filename: "linux-x64-0.28.2.tgz", hashes: [] }],
};

describe("tarballSizeBound", () => {
	// Measured against registry.npmjs.org on 2026-11-14: the packument's
	// unpacked size and file count, and the tarball's length from
	// `Content-Range`. A bound under the real length would let a bundle past
	// the threshold unmeasured.
	it.each([
		["@esbuild/linux-x64@0.28.2", 11_428_465, 3, 4_741_809],
		["@next/swc-linux-x64-gnu@16.4.6", 100_917_895, 3, 35_233_522],
		["@rspack/binding-linux-x64-gnu@2.3.2", 51_628_390, 4, 21_457_290],
		["typescript@7.0.2", 2_497_498, 416, 365_612],
	])("holds %s", (_name, unpackedSize, fileCount, length) => {
		expect(tarballSizeBound(unpackedSize, fileCount)).toBeGreaterThanOrEqual(length);
	});

	// Random bytes do not compress, which is where gzip stores the input and its
	// framing costs the most. The archive stands in as the bytes plus a header
	// and the end-of-archive blocks.
	it.each([
		["stored", { level: 0 }],
		["the fastest level", { level: 1 }],
		["the default level", { level: 6 }],
		["the best level", { level: 9 }],
		["the smallest buffer", { level: 6, memLevel: 1 }],
	] as const)("holds incompressible data gzipped at %s", (_case, options) => {
		const size = 4 * 1024 * 1024;
		const archive = Buffer.concat([randomBytes(size), Buffer.alloc(512 + 10_240)]);
		expect(tarballSizeBound(size, 1)).toBeGreaterThanOrEqual(gzipSync(archive, options).length);
	});

	// Bytes from 144 up take nine bits each in deflate's fixed codes, the most
	// any byte costs, and a small buffer cuts them into short blocks, each with
	// framing of its own: the worst case the bound has to hold.
	it.each([
		["the smallest window and buffer", { windowBits: 9, memLevel: 1 }],
		["a small window and buffer", { windowBits: 9, memLevel: 4 }],
		["the defaults", {}],
	] as const)("holds bytes costly to code in fixed codes, with %s", (_case, options) => {
		const size = 4 * 1024 * 1024;
		const costly = Buffer.from(randomBytes(size).map((byte) => 144 + (byte % 112)));
		const archive = Buffer.concat([costly, Buffer.alloc(512 + 10_240)]);
		const gzipped = gzipSync(archive, { ...options, level: 6, strategy: constants.Z_FIXED });
		expect(tarballSizeBound(size, 1)).toBeGreaterThanOrEqual(gzipped.length);
	});

	it("is the ecosystem's bound only where the packument gives both numbers, as counts", () => {
		const ecosystem = new NpmEcosystem({
			optional: true,
			peer: true,
			dev: false,
			platforms: allPlatforms,
		});
		const dist = { tarball: TARBALL, filename: "linux-x64-0.28.2.tgz", hashes: [] };
		expect
			.soft(ecosystem.sizeBound({ ...dist, unpackedSize: 10, fileCount: 1 }))
			.toBe(tarballSizeBound(10, 1));
		expect.soft(ecosystem.sizeBound({ ...dist, unpackedSize: 10 })).toBeUndefined();
		expect.soft(ecosystem.sizeBound(dist)).toBeUndefined();
		expect
			.soft(ecosystem.sizeBound({ ...dist, unpackedSize: -1e9, fileCount: 1 }))
			.toBeUndefined();
		expect
			.soft(ecosystem.sizeBound({ ...dist, unpackedSize: 10, fileCount: 1.5 }))
			.toBeUndefined();
		expect
			.soft(ecosystem.sizeBound({ ...dist, unpackedSize: Number.NaN, fileCount: 1 }))
			.toBeUndefined();
	});
});

/** A client that answers every request with `respond`, recording each `Range` it was sent. */
const clientFor = (respond: () => Response, ranges: Array<string | undefined>) =>
	HttpClient.make((request) => {
		ranges.push(request.headers["range"]);
		return Effect.succeed(HttpClientResponse.fromWeb(request, respond()));
	});

const probe = (respond: () => Response, probeSizes?: boolean, times = 1) => {
	const ranges: Array<string | undefined> = [];
	return Effect.runPromise(
		make({ skipPreflight: true, probeSizes }).pipe(
			Effect.flatMap((registry) =>
				Effect.forEach(Array.from({ length: times }), () =>
					registry.size === undefined
						? Effect.succeed(undefined)
						: registry.size(manifest, manifest.dists[0], REGISTRY),
				),
			),
			Effect.map((sizes) => ({ sizes, ranges })),
			Effect.provideService(HttpClient.HttpClient, clientFor(respond, ranges)),
		),
	);
};

describe("the size probe", () => {
	it.each([
		[
			"a ranged answer's Content-Range",
			() =>
				new Response("x", {
					status: 206,
					headers: { "content-range": "bytes 0-0/4741809" },
				}),
			4_741_809,
		],
		[
			"a whole answer's Content-Length",
			() => new Response("whole", { status: 200, headers: { "content-length": "5" } }),
			5,
		],
		[
			"a ranged answer whose Content-Range a page cannot read",
			() => new Response("x", { status: 206 }),
			undefined,
		],
	])("reads %s", async (_case, respond, expected) => {
		const { sizes, ranges } = await probe(respond);
		expect.soft(sizes).toEqual([expected]);
		expect.soft(ranges).toEqual(["bytes=0-0"]);
	});

	it("asks once for a tarball however often it is asked about", async () => {
		const { ranges } = await probe(
			() => new Response("x", { status: 206, headers: { "content-range": "bytes 0-0/9" } }),
			undefined,
			3,
		);
		expect(ranges).toHaveLength(1);
	});

	it("sends nothing where sizes are not probed", async () => {
		const { sizes, ranges } = await probe(() => new Response("x", { status: 206 }), false);
		expect.soft(sizes).toEqual([undefined]);
		expect.soft(ranges).toEqual([]);
	});
});

describe("filePlatforms", () => {
	const ecosystem = new NpmEcosystem({
		optional: true,
		peer: true,
		dev: false,
		platforms: allPlatforms,
	});
	const withLibc = (libc: ReadonlyArray<string> | undefined): NpmManifest => ({
		...manifest,
		edges: [],
		metadata: { os: ["linux"], cpu: ["x64"], libc },
	});

	it.each([
		["musl alone", ["musl"], ["linux-x64-musl"]],
		["glibc alone", ["glibc"], ["linux-x64"]],
		["no libc", undefined, ["linux-x64", "linux-x64-musl"]],
		["both", ["glibc", "musl"], ["linux-x64", "linux-x64-musl"]],
		["anything but glibc", ["!glibc"], ["linux-x64-musl"]],
	])("names a package whose libc is %s", (_case, libc, platforms) => {
		const built = withLibc(libc);
		expect(ecosystem.filePlatforms(built)).toEqual(platforms);
	});
});

/** A ranged answer whose body never starts. */
const stalled = () =>
	new Response(new ReadableStream({ start: () => {} }), {
		status: 206,
		headers: { "content-range": "bytes 0-0/9" },
	});

describe("a size probe whose body never starts", () => {
	it("answers from its headers within the request timeout", async () => {
		const size = await Effect.runPromise(
			make({ skipPreflight: true, requestTimeoutMs: 50 }).pipe(
				Effect.flatMap((registry) =>
					registry.size === undefined
						? Effect.succeed(undefined)
						: registry.size(manifest, manifest.dists[0], REGISTRY),
				),
				Effect.provideService(HttpClient.HttpClient, clientFor(stalled, [])),
			),
		);
		expect(size).toBe(9);
	});
});
