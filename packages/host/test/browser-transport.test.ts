import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import { expect, it } from "vitest";

import { strictTls } from "@packall/core";
import * as host from "@packall/host";
import { layerTransport } from "@packall/host/browser";
import { Tty } from "@packall/host/cli";
import { Transport } from "@packall/plugin";

it("loads no runtime adapter from the main entry point", () => {
	expect(Object.keys(host).toSorted()).toEqual(["Host", "projectRunInputs"]);
});

it("names the terminal service after the package that owns it", () => {
	expect(Tty.key).toBe("@packall/host/Tty");
});

/**
 * The headers `fetch` was handed for one request through the browser transport,
 * made as a backend makes it: with the client its layer was built with, outside
 * anything the transport's layer provides.
 */
const sentFor = (headers: Readonly<Record<string, string>>) => {
	const sent: Array<Headers> = [];
	const fetch: typeof globalThis.fetch = (_input, init) => {
		sent.push(new Headers(init?.headers));
		return Promise.resolve(new Response("{}"));
	};

	return Effect.runPromise(
		Effect.gen(function* () {
			const transport = yield* Transport;
			const built = yield* Layer.build(
				transport.layerFor({ requestTimeoutMs: 1_000, tls: strictTls }),
			);
			const client = Context.get(built, HttpClient.HttpClient);
			yield* client.get("https://files.example/demo-1.0.tar.gz", { headers });
			return sent;
		}).pipe(
			Effect.scoped,
			Effect.provideService(FetchHttpClient.Fetch, fetch),
			Effect.provide(layerTransport),
		),
	);
};

// A header that is not CORS-safelisted makes a browser preflight the request,
// and a registry whose answer does not allow it fails the request unnamed.
it("sends no user-agent and no trace context, and keeps the headers a backend chose", async () => {
	const [sent] = await sentFor({
		accept: "application/octet-stream, */*",
		authorization: "Bearer token",
		range: "bytes=-1000",
		"user-agent": "a-backend/1.0",
	});

	expect.soft(sent && [...sent.keys()].toSorted()).toEqual(["accept", "authorization", "range"]);
	expect.soft(sent?.get("range")).toBe("bytes=-1000");
});
