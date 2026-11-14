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

	it("is the ecosystem's bound only where the packument gives both numbers", () => {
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
		["no libc", undefined, ["linux-x64"]],
		["both", ["glibc", "musl"], ["linux-x64"]],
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
