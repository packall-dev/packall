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

import { connectTimeoutFor } from "@packall/registry-npm";
import { Transport } from "../transport.js";

const layerFor = (requestTimeoutMs: number): Layer.Layer<HttpClient.HttpClient> =>
	NodeHttpClient.layerUndiciNoDispatcher.pipe(
		Layer.provide(
			Layer.effect(NodeHttpClient.Dispatcher)(
				Effect.acquireRelease(
					Effect.sync(
						() =>
							new Undici.Agent({
								connect: { timeout: connectTimeoutFor(requestTimeoutMs) },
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
});
