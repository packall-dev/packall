import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { describe, expect, it } from "vitest";

import type { PackageManifest } from "@packall/core";
import { parseNpmrc } from "../src/npmrc/parse.js";
import { make } from "../src/registry.js";
import { defined } from "./defined.js";

const REGISTRY = "https://gitlab.test/api/v4/projects/123/packages/npm/";
const TARBALL = `${REGISTRY}@acme/thing/-/@acme/thing-1.0.0.tgz`;
const STORAGE = "https://storage.googleapis.test/objects/thing.tgz?X-Goog-Signature=abc";

const npmrc = parseNpmrc(
	"//gitlab.test/api/v4/projects/123/packages/npm/:_authToken=gldt-TESTTOKEN",
	{},
);

const manifest: PackageManifest = {
	name: "@acme/thing",
	version: "1.0.0",
	edges: [],
	metadata: {},
	dists: [{ tarball: TARBALL, filename: "thing-1.0.0.tgz", hashes: [] }],
};

type Seen = { readonly url: string; readonly authorization: string | undefined };

/**
 * A client that answers from a table, recording what it was asked. It keys on the resolved `url`,
 * not on `request.url`, which leaves out the query string that holds a pre-signed URL's grant.
 */
const clientFor = (responses: Record<string, () => Response>, seen: Array<Seen>) =>
	HttpClient.make((request, url) => {
		const authorization = request.headers["authorization"];
		seen.push({ url: url.href, authorization });

		const respond = responses[url.href];
		return Effect.succeed(
			HttpClientResponse.fromWeb(
				request,
				respond === undefined ? new Response(null, { status: 404 }) : respond(),
			),
		);
	});

const download = (responses: Record<string, () => Response>, seen: Array<Seen>) =>
	Effect.runPromise(
		make({ npmrc, skipPreflight: true }).pipe(
			Effect.flatMap((registry) => registry.download(manifest, manifest.dists[0], REGISTRY)),
			Effect.provideService(HttpClient.HttpClient, clientFor(responses, seen)),
		),
	);

describe("redirects", () => {
	// GitLab serves tarballs held in object storage as a 302.
	it("follows a 302 into object storage", async () => {
		const seen: Array<Seen> = [];
		const bytes = await download(
			{
				[TARBALL]: () =>
					new Response(null, { status: 302, headers: { location: STORAGE } }),
				[STORAGE]: () => new Response(new Uint8Array([1, 2, 3])),
			},
			seen,
		);

		expect(bytes).toEqual(new Uint8Array([1, 2, 3]));
		expect(seen.map((entry) => entry.url)).toEqual([TARBALL, STORAGE]);
	});

	// The token would reach a third party, and a pre-signed URL rejects a request that carries a
	// second credential.
	it("drops the token when the redirect crosses origins", async () => {
		const seen: Array<Seen> = [];
		await download(
			{
				[TARBALL]: () =>
					new Response(null, { status: 302, headers: { location: STORAGE } }),
				[STORAGE]: () => new Response(new Uint8Array([1])),
			},
			seen,
		);

		expect(defined(seen[0]).authorization).toBe("Bearer gldt-TESTTOKEN");
		expect(defined(seen[1]).authorization).toBeUndefined();
	});

	// Artifactory can redirect `/npm-remote/` to `/npm-remote-cache/`, which needs the credential.
	it("keeps the token when the redirect stays on the same origin", async () => {
		const seen: Array<Seen> = [];
		const elsewhere = `${REGISTRY}elsewhere/thing-1.0.0.tgz`;
		await download(
			{
				[TARBALL]: () =>
					new Response(null, { status: 302, headers: { location: elsewhere } }),
				[elsewhere]: () => new Response(new Uint8Array([7])),
			},
			seen,
		);

		expect(defined(seen[1]).authorization).toBe("Bearer gldt-TESTTOKEN");
	});
});
