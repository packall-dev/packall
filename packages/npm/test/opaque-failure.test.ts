import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { describe, expect, it } from "vitest";

import type { BundlerError, TransportFailureVisibility } from "@packall/core";
import { make } from "../src/registry.js";
import { noRetry } from "../src/retry.js";

const REGISTRY = "https://registry.npmjs.org/";
const NAME = "@effect/platform-web";
const PACKUMENT = `${REGISTRY}@effect%2fplatform-web`;

const blocked = (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch"));

const fetchFrom = (
	routes: Readonly<Record<string, () => Promise<Response>>>,
	seen: Array<string>,
): typeof globalThis.fetch => {
	const fetch: typeof globalThis.fetch = (input) => {
		const url =
			typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		seen.push(url);
		return (routes[url] ?? blocked)();
	};

	return fetch;
};

const failure = async (
	routes: Readonly<Record<string, () => Promise<Response>>>,
	transportFailureVisibility: TransportFailureVisibility,
): Promise<{ error: BundlerError; seen: Array<string> }> => {
	const seen: Array<string> = [];
	const error = await Effect.runPromise(
		make({
			skipPreflight: true,
			retry: noRetry,
			transportFailureVisibility,
		}).pipe(
			Effect.flatMap((registry) => registry.packument(NAME, REGISTRY)),
			Effect.flip,
			Effect.provide(FetchHttpClient.layer),
			Effect.provideService(FetchHttpClient.Fetch, fetchFrom(routes, seen)),
		),
	);
	return { error, seen };
};

describe("a request failure with no readable response", () => {
	it("reports the ambiguity without making a second request", async () => {
		const { error, seen } = await failure({}, "opaque");

		expect(error._tag).toBe("RegistryResponseUnavailableError");
		expect(error.message).toContain(NAME);
		expect(error.message).toContain("may not exist");
		expect(seen).toEqual([PACKUMENT]);
	});

	it("keeps a detailed transport failure actionable", async () => {
		const { error, seen } = await failure({}, "detailed");

		expect(error._tag).toBe("RegistryUnreachableError");
		expect(error.message).toContain("Failed to fetch");
		expect(error.message).toContain("whether the registry requires a proxy");
		expect(error.message).not.toContain(".npmrc");
		expect(seen).toEqual([PACKUMENT]);
	});

	it("reports a readable 404 as a missing package", async () => {
		const { error, seen } = await failure(
			{ [PACKUMENT]: () => Promise.resolve(new Response(null, { status: 404 })) },
			"opaque",
		);

		expect(error._tag).toBe("PackageNotFoundError");
		expect(error.message).toContain(NAME);
		expect(seen).toEqual([PACKUMENT]);
	});
});

describe("a backend's headers", () => {
	it.each([
		["names no user-agent of its own", undefined, null],
		["sends the one it is given", { "user-agent": "a-tool/1.0" }, "a-tool/1.0"],
	])("%s", async (_, headers, expected) => {
		const seen: Array<string | null> = [];
		const fetch: typeof globalThis.fetch = (_input, init) => {
			seen.push(new Headers(init?.headers).get("user-agent"));
			return blocked();
		};

		await Effect.runPromise(
			make({ skipPreflight: true, retry: noRetry, headers }).pipe(
				Effect.flatMap((registry) => registry.packument(NAME, REGISTRY)),
				Effect.flip,
				Effect.provide(FetchHttpClient.layer),
				Effect.provideService(FetchHttpClient.Fetch, fetch),
			),
		);

		expect(seen).toEqual([expected]);
	});
});
