import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";

import { TransportFailureVisibility } from "@packall/core";
import { Transport } from "@packall/plugin";

// A user-agent header can trigger a CORS preflight that the public registries reject.
const withoutUserAgent = Layer.effect(HttpClient.HttpClient)(
	Effect.gen(function* () {
		const client = yield* HttpClient.HttpClient;
		return HttpClient.mapRequest(client, HttpClientRequest.removeHeader("user-agent"));
	}),
);

/**
 * The `fetch`-backed HTTP backend for a page. Uses the browser's trust store
 * and leaves request deadlines to the registry backend.
 */
export const layerBrowserTransport: Layer.Layer<Transport> = Layer.succeed(Transport)({
	layerFor: () =>
		withoutUserAgent.pipe(
			Layer.provide(FetchHttpClient.layer),
			// Trace headers trigger a CORS preflight. npmjs rejects it and fetch
			// reports a generic failure before the registry receives the GET.
			Layer.provideMerge(Layer.succeed(HttpClient.TracerPropagationEnabled)(false)),
		),
	canProbeRoot: false,
	// npmjs does not expose `Content-Range` to pages, so npm cannot probe tarball sizes.
	readsEveryHeader: false,
	// A rejected fetch may hide an HTTP response; see notes/traps.md.
	failureVisibility: TransportFailureVisibility.Opaque,
});
