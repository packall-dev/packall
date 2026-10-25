import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import { expect, it } from "vitest";

import { Transport } from "@packall/cli-core";
import { strictTls } from "@packall/core";
import { layerTransport } from "../src/lib/browser/services";

/** The headers `fetch` was handed for one request a backend makes through the runner's transport. */
const sentFor = (headers: Readonly<Record<string, string>>) => {
	const sent: Array<Headers> = [];
	const fetch: typeof globalThis.fetch = (_input, init) => {
		sent.push(new Headers(init?.headers));
		return Promise.resolve(new Response("{}"));
	};

	return Effect.runPromise(
		Effect.gen(function* () {
			const transport = yield* Transport;
			yield* HttpClient.get("https://files.example/demo-1.0.tar.gz", { headers }).pipe(
				Effect.provide(transport.layerFor({ requestTimeoutMs: 1_000, tls: strictTls })),
				Effect.provideService(FetchHttpClient.Fetch, fetch),
			);
			return sent;
		}).pipe(Effect.provide(layerTransport)),
	);
};

// A header that is not CORS-safelisted makes a browser preflight the request,
// and a registry whose answer does not allow it fails the request unnamed.
it("sends no user-agent and no trace context, and keeps the headers a backend chose", async () => {
	const [sent] = await sentFor({
		accept: "application/octet-stream, */*",
		range: "bytes=-1000",
		"user-agent": "packall (+https://www.npmjs.com/package/@packall/cli)",
	});

	expect.soft(sent && [...sent.keys()].toSorted()).toEqual(["accept", "range"]);
	expect.soft(sent?.get("range")).toBe("bytes=-1000");
});
