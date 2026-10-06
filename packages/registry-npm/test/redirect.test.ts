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

/** One request, as the fake client saw it. */
type Seen = { readonly url: string; readonly authorization: string | undefined };

/**
 * A client that answers from a table, recording what it was asked.
 *
 * Built on the real `make`, so what is under test is this package's wiring — not
 * whether Effect's redirect helper works in isolation.
 *
 * It keys on the **resolved** `url`, the second argument, and not on
 * `request.url`. Those differ: a query string lives in `urlParams` and a real
 * transport composes the two at send time, so keying on `request.url` silently
 * drops it. That matters exactly here — the grant in a pre-signed storage URL
 * *is* the query string, so a fake reading the wrong field reports a redirect
 * losing the credential when nothing of the sort happens.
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
		make({ registry: REGISTRY, npmrc, skipPreflight: true }).pipe(
			Effect.flatMap((registry) => registry.download(manifest, manifest.dists[0])),
			Effect.provideService(HttpClient.HttpClient, clientFor(responses, seen)),
		),
	);

describe("redirects", () => {
	// Regression, reported from a real GitLab instance. Tarballs held in object
	// storage are served as a 302, and nothing followed it: the run failed with
	// `HTTP 302`, which is not retried — correctly, since the registry answered
	// perfectly well and we were the ones not listening.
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

	// Both a leak and a hard failure. The token would reach a third party, and a
	// pre-signed URL rejects a request carrying a second authentication mechanism
	// — so a hand-rolled redirect that forwarded headers would fail *and* leak.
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

	// Same host, so the credential is still ours to send — Artifactory pointing
	// `/npm-remote/` at `/npm-remote-cache/` is the case, and dropping auth there
	// would turn a working redirect into a 401.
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
