import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Result from "effect/Result";
import { expect, it } from "vitest";

import { NpmEcosystem } from "../src/ecosystem.js";
import { make } from "../src/registry.js";
import { noRetry } from "../src/retry.js";
import { defined } from "./defined.js";

const REGISTRY = "https://registry.npmjs.org/";

const published = {
	name: "demo",
	"dist-tags": { latest: "1.1.0" },
	versions: {
		"1.0.0": { dist: { tarball: `${REGISTRY}demo/-/demo-1.0.0.tgz` } },
		"1.1.0": {
			optionalDependencies: { binding: "^1" },
			os: ["darwin"],
			dist: { tarball: `${REGISTRY}demo/-/demo-1.1.0.tgz` },
		},
	},
};

// The backend's packument goes to the ecosystem as it is, with no cast between
// them: the service keeps npm's metadata types.
it("hands the backend's packument straight to npm's ecosystem", async () => {
	const fetch: typeof globalThis.fetch = () => Promise.resolve(Response.json(published));
	const npm = new NpmEcosystem();

	const packument = await Effect.runPromise(
		make({ registry: REGISTRY, skipPreflight: true, retry: noRetry }).pipe(
			Effect.flatMap((registry) => registry.packument("demo")),
			Effect.provide(FetchHttpClient.layer),
			Effect.provideService(FetchHttpClient.Fetch, fetch),
		),
	);

	const selected = npm.selectVersions(
		packument,
		{ _tag: "Tag", tag: "latest" },
		{ all: false, includePrerelease: false },
	);
	const manifest = defined(packument.versions["1.1.0"]);
	const [edge] = manifest.edges;

	expect.soft(selected).toEqual(Result.succeed(["1.1.0"]));
	expect.soft(npm.platformsOf(manifest)).toEqual(["darwin"]);
	expect.soft(npm.followsEdge(defined(edge))).toBe(true);
});
