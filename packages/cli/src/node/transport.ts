/**
 * The Node `Transport`, backed by undici.
 *
 * An HTTP client with a bounded connect phase. Interrupting an Effect does not
 * close a socket that is still mid-handshake, and undici's own connect timeout
 * defaults to 10s. Against a blackholed host — a VPN that is down, a proxy that
 * silently drops SYNs — that leaves the run printing "registry unreachable" on
 * schedule and then sitting there for another ten seconds, because the pending
 * socket keeps Node's event loop alive. Which is the original complaint: it
 * looks like a hang.
 *
 * `connectTimeoutFor` keeps this consistent with the deadlines the registry
 * backend enforces, so the process is done when the run says it is.
 *
 * A browser cannot do this at all — `fetch` exposes no connect-phase knob, only
 * whole-request abort — which is the reason this is a service and not a shared
 * layer.
 */
import { NodeHttpClient } from "@effect/platform-node";
import Undici from "@effect/platform-node/Undici";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as HttpClient from "effect/unstable/http/HttpClient";

import { connectTimeoutFor, TransportFailureVisibility } from "@packall/registry-npm";
import { Transport } from "../transport.js";

/**
 * `connect` is where TLS trust has to land.
 *
 * undici verifies against Node's bundled root store and offers no way to say
 * otherwise per request — the dispatcher is the only place that decision can be
 * made, which is why the whole `.npmrc` reaches this far down. Without it,
 * `strict-ssl=false` and `cafile` are read, understood, and then ignored, and a
 * registry behind an internal CA fails a handshake that npm completes.
 *
 * The CA list is *added* to the system store rather than replacing it, and is
 * left off entirely when empty so the default store stays in place.
 */
const layerFor = ({
	requestTimeoutMs,
	tls,
}: Transport.Options): Layer.Layer<HttpClient.HttpClient> =>
	NodeHttpClient.layerUndiciNoDispatcher.pipe(
		Layer.provide(
			Layer.effect(NodeHttpClient.Dispatcher)(
				Effect.acquireRelease(
					Effect.sync(
						() =>
							new Undici.Agent({
								connect: {
									timeout: connectTimeoutFor(requestTimeoutMs),
									rejectUnauthorized: tls.rejectUnauthorized,
									...(tls.ca.length > 0 ? { ca: [...tls.ca] } : {}),
								},
							}),
					),
					(dispatcher) => Effect.promise(() => dispatcher.destroy()),
				),
			),
		),
	);

/** The undici-backed HTTP backend. */
export const layerTransport: Layer.Layer<Transport> = Layer.succeed(Transport)({
	layerFor,
	canProbeRoot: true,
	failureVisibility: TransportFailureVisibility.Detailed,
});
