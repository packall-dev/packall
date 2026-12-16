import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { describe, expect, it } from "vitest";

import {
	AuthenticationError,
	IntegrityError,
	PackageNotFoundError,
	RegistryResponseError,
	RegistryResponseUnavailableError,
	RegistryUnreachableError,
} from "@packall/core";
import { parsePackument } from "../src/packument.js";
import { encodePackageName, isTransient, make, tarballUrl } from "../src/registry.js";
import { preflightTimeoutFor } from "../src/timeouts.js";
import { defined } from "./defined.js";

describe("encodePackageName", () => {
	// The registry addresses scoped packages with an encoded slash.
	it("encodes the slash in a scoped name", () => {
		expect(encodePackageName("@babel/core")).toBe("@babel%2fcore");
	});

	it("leaves an unscoped name alone", () => {
		expect(encodePackageName("lodash")).toBe("lodash");
	});
});

describe("preflightTimeoutFor", () => {
	// Raising `--timeout` for a slow link must not turn a missing network into a
	// long wait: the ceiling on waiting for a network that may not be there is
	// its own thing.
	it("caps a generous request timeout at the network ceiling", () => {
		expect(preflightTimeoutFor({}, 30_000)).toBe(10_000);
	});

	// One deadline, not a family of them. The whole run — preflight, connect and
	// a request — is bounded by the number in `--help`, so the progress line can
	// count towards it and mean it.
	it("matches the default request timeout exactly", () => {
		expect(preflightTimeoutFor({}, 10_000)).toBe(10_000);
	});

	// Regression: `--timeout 3000` used to still report "no response within
	// 8000ms", because the flag reached the request timeout but never the
	// preflight. The flag exists precisely to bound how long a dead registry
	// can stall the run, and preflight is the first thing it has to bound.
	it("never exceeds a request timeout tighter than the default", () => {
		expect(preflightTimeoutFor({}, 3_000)).toBe(3_000);
	});

	it("honours an explicit preflight timeout over both", () => {
		expect(preflightTimeoutFor({ preflightTimeoutMs: 500 }, 30_000)).toBe(500);
	});
});

describe("isTransient", () => {
	// Getting this wrong in either direction is costly: retrying a 404 makes a
	// typo take twelve seconds to report, and not retrying a 503 fails a run
	// that would have succeeded.
	it("retries connection-level failures", () => {
		expect(isTransient(new RegistryUnreachableError("https://r/", "reset"))).toBe(true);
		expect(isTransient(new RegistryResponseUnavailableError("https://r/", "package"))).toBe(
			true,
		);
	});

	it("retries 5xx and 429", () => {
		expect(isTransient(new RegistryResponseError("u", "boom", { status: 503 }))).toBe(true);
		expect(isTransient(new RegistryResponseError("u", "slow down", { status: 429 }))).toBe(
			true,
		);
	});

	it("does not retry a considered 4xx answer", () => {
		expect(isTransient(new RegistryResponseError("u", "bad", { status: 400 }))).toBe(false);
		expect(isTransient(new PackageNotFoundError("nope", "https://r/"))).toBe(false);
		expect(isTransient(new AuthenticationError("https://r/", 401))).toBe(false);
	});

	it("does not retry an integrity failure", () => {
		expect(isTransient(new IntegrityError("p", "1.0.0", "a", "b"))).toBe(false);
	});
});

describe("parsePackument", () => {
	const raw = {
		name: "demo",
		"dist-tags": { latest: "1.1.0", next: "2.0.0-beta.1" },
		versions: {
			"1.0.0": {
				name: "demo",
				version: "1.0.0",
				dependencies: { lodash: "^4" },
				optionalDependencies: { fsevents: "^2" },
				peerDependencies: { react: "^18" },
				peerDependenciesMeta: { react: { optional: true } },
				os: ["darwin"],
				cpu: ["arm64"],
				deprecated: "old",
				dist: {
					tarball: "https://r/demo/-/demo-1.0.0.tgz",
					integrity: "sha512-abc",
					shasum: "def",
				},
			},
			"1.1.0": {
				name: "demo",
				version: "1.1.0",
				dist: { tarball: "https://r/demo/-/demo-1.1.0.tgz" },
			},
		},
	};

	it("maps the registry document onto our model", () => {
		const packument = defined(parsePackument("demo", raw));
		expect.soft(packument.name).toBe("demo");
		expect.soft(packument.distTags).toEqual({ latest: "1.1.0", next: "2.0.0-beta.1" });
		expect.soft(Object.keys(packument.versions)).toEqual(["1.0.0", "1.1.0"]);

		const v1 = defined(packument.versions["1.0.0"]);
		expect.soft(v1.edges).toEqual([
			{
				name: "lodash",
				requirement: "^4",
				optional: false,
				label: "prod",
				metadata: { kind: "prod" },
			},
			{
				name: "fsevents",
				requirement: "^2",
				optional: true,
				label: "optional",
				metadata: { kind: "optional" },
			},
		]);
		expect.soft(v1.metadata).toEqual({ os: ["darwin"], cpu: ["arm64"], libc: undefined });
		expect.soft(v1.deprecated).toBe("old");
		expect.soft(v1.dists[0].integrity).toBe("sha512-abc");
		expect.soft(v1.dists[0].shasum).toBe("def");
		expect
			.soft(v1.dists[0].hashes)
			.toEqual([{ algorithm: "sha512", digest: "abc", encoding: "base64" }]);
	});

	it("makes an edge of a peer, unless the manifest marks it optional", () => {
		const packument = defined(
			parsePackument("plugin", {
				versions: {
					"1.0.0": {
						peerDependencies: { host: "^1.0.0", "optional-host": "^1.0.0" },
						peerDependenciesMeta: { "optional-host": { optional: true } },
						dist: { tarball: "https://r/plugin/-/plugin-1.0.0.tgz" },
					},
				},
			}),
		);
		expect(defined(packument.versions["1.0.0"]).edges).toEqual([
			{
				name: "host",
				requirement: "^1.0.0",
				optional: false,
				label: "peer",
				metadata: { kind: "peer" },
			},
		]);
	});

	// Registries differ in which optional fields they emit; rejecting unfamiliar
	// metadata would make the tool useless against the private registries it
	// exists to serve.
	it("tolerates missing optional fields", () => {
		const packument = defined(parsePackument("demo", raw));
		const v11 = defined(packument.versions["1.1.0"]);
		expect.soft(v11.edges).toEqual([]);
		expect.soft(v11.dists[0].integrity).toBeUndefined();
		expect.soft(v11.dists[0].hashes).toEqual([]);
	});

	// A bundle keeps npm's layout, so the stored name is the canonical one even
	// when the registry serves the file from somewhere else.
	it("names a dist the npm way, whatever its tarball URL", () => {
		const packument = defined(
			parsePackument("@acme/demo", {
				versions: {
					"1.0.0": {
						version: "1.0.0",
						dist: { tarball: "https://r/download/@acme/demo/1.0.0/abc123" },
					},
				},
			}),
		);
		const dist = defined(packument.versions["1.0.0"]).dists[0];
		expect(dist.filename).toBe("demo-1.0.0.tgz");
		expect(dist.tarball).toBe("https://r/download/@acme/demo/1.0.0/abc123");
	});

	it("defaults dist-tags to empty rather than failing", () => {
		const packument = defined(
			parsePackument("demo", { versions: { "1.0.0": raw.versions["1.0.0"] } }),
		);
		expect(packument.distTags).toEqual({});
	});

	// A version with no tarball URL cannot be downloaded, so it is not a usable
	// choice however well-formed the rest of it is.
	it("drops versions with no tarball", () => {
		const packument = defined(
			parsePackument("demo", { versions: { "1.0.0": { version: "1.0.0", dist: {} } } }),
		);
		expect(Object.keys(packument.versions)).toEqual([]);
	});

	it.each([null, "string", 42, {}, { versions: null }])("rejects %s", (body) => {
		expect(parsePackument("demo", body)).toBeNull();
	});
});

describe("tarballUrl", () => {
	const manifest = { name: "demo", version: "1.0.0" };
	const dist = {
		tarball: "https://upstream.example/demo/-/demo-1.0.0.tgz",
		filename: "demo-1.0.0.tgz",
		hashes: [],
	};

	it("uses the registry's own URL when rewriting is off", () => {
		expect(tarballUrl(manifest, dist, "https://proxy.corp/api/npm/repo/", false)).toBe(
			"https://upstream.example/demo/-/demo-1.0.0.tgz",
		);
	});

	// Some Artifactory remote-repository setups return upstream URLs they will
	// not themselves serve.
	it("rewrites to the configured registry when asked", () => {
		expect(tarballUrl(manifest, dist, "https://proxy.corp/api/npm/repo/", true)).toBe(
			"https://proxy.corp/api/npm/repo/demo/-/demo-1.0.0.tgz",
		);
	});

	// The case the flag exists for, and the one an origin-only check used to
	// skip: same host, wrong path.
	it("rewrites a same-host URL that points at the wrong path", () => {
		const wrongPath = { ...dist, tarball: "https://proxy.corp/other-repo/demo-1.0.0.tgz" };
		expect(tarballUrl(manifest, wrongPath, "https://proxy.corp/api/npm/repo/", true)).toBe(
			"https://proxy.corp/api/npm/repo/demo/-/demo-1.0.0.tgz",
		);
	});

	it("is idempotent — an already-canonical URL maps to itself", () => {
		const canonical = "https://proxy.corp/api/npm/repo/demo/-/demo-1.0.0.tgz";
		const already = { ...dist, tarball: canonical };
		expect(tarballUrl(manifest, already, "https://proxy.corp/api/npm/repo/", true)).toBe(
			canonical,
		);
	});

	it("builds scoped paths the way a registry serves them", () => {
		const scoped = { name: "@babel/core", version: "7.24.0" };
		const scopedDist = {
			tarball: "https://upstream.example/@babel/core/-/core-7.24.0.tgz",
			filename: "core-7.24.0.tgz",
			hashes: [],
		};
		expect(tarballUrl(scoped, scopedDist, "https://proxy.corp/npm/", true)).toBe(
			"https://proxy.corp/npm/@babel/core/-/core-7.24.0.tgz",
		);
	});

	// With rewriting on, the returned URL is never read, so garbage in it cannot
	// break anything. With rewriting off there is nothing else to fall back to.
	it("does not depend on the returned URL being well-formed", () => {
		const broken = { ...dist, tarball: "not a url" };
		expect(tarballUrl(manifest, broken, "https://proxy.corp/", true)).toBe(
			"https://proxy.corp/demo/-/demo-1.0.0.tgz",
		);
		expect(tarballUrl(manifest, broken, "https://proxy.corp/", false)).toBe("not a url");
	});
});

describe("packument retries", () => {
	const REGISTRY = "https://registry.test/";
	const VALID_PACKUMENT = JSON.stringify({
		name: "demo",
		versions: {
			"1.0.0": {
				name: "demo",
				version: "1.0.0",
				dist: { tarball: "https://registry.test/demo/-/demo-1.0.0.tgz" },
			},
		},
	});
	const fastRetry = { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0 };

	it.each([
		["non-JSON HTML body", "<html>login required</html>", "response was not valid JSON"],
		[
			"non-packument JSON body",
			'{"error":"not a packument"}',
			"response is not a valid packument",
		],
	])("does not retry a permanent HTTP 200 %s", async (_, body, reason) => {
		let attempts = 0;
		const error = await Effect.runPromise(
			Effect.gen(function* () {
				const service = yield* make({
					registries: [{ _tag: "Default", url: REGISTRY }],
					retry: fastRetry,
				});
				return yield* Effect.flip(service.packument("demo", REGISTRY));
			}).pipe(
				Effect.provideService(
					HttpClient.HttpClient,
					HttpClient.make((request) => {
						attempts += 1;
						return Effect.succeed(
							HttpClientResponse.fromWeb(
								request,
								new Response(body, { status: 200 }),
							),
						);
					}),
				),
			),
		);

		expect.soft(attempts).toBe(1);
		expect.soft(error).toMatchObject({ _tag: "RegistryResponseError", status: 200 });
		expect.soft(error.message).toContain(reason);
	});

	it("still retries a midstream body read failure", async () => {
		let attempts = 0;
		const packument = await Effect.runPromise(
			Effect.gen(function* () {
				const service = yield* make({
					registries: [{ _tag: "Default", url: REGISTRY }],
					retry: fastRetry,
				});
				return yield* service.packument("demo", REGISTRY);
			}).pipe(
				Effect.provideService(
					HttpClient.HttpClient,
					HttpClient.make((request) => {
						attempts += 1;
						if (attempts === 1) {
							const broken = new ReadableStream<Uint8Array>({
								start(controller) {
									controller.enqueue(new TextEncoder().encode('{"name":"de'));
									controller.error(new TypeError("terminated"));
								},
							});
							return Effect.succeed(
								HttpClientResponse.fromWeb(
									request,
									new Response(broken, { status: 200 }),
								),
							);
						}
						return Effect.succeed(
							HttpClientResponse.fromWeb(
								request,
								new Response(VALID_PACKUMENT, { status: 200 }),
							),
						);
					}),
				),
			),
		);

		expect.soft(attempts).toBe(2);
		expect.soft(Object.keys(packument.versions)).toEqual(["1.0.0"]);
	});
});
