import { getCACertificates } from "node:tls";

import { NodeHttpClient } from "@effect/platform-node";
import Undici from "@effect/platform-node/Undici";
import * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";

import { connectTimeoutFor, TransportFailureVisibility } from "@packall/core";
import { Transport } from "@packall/plugin";

/**
 * undici takes TLS trust only through the dispatcher, so the `.npmrc` settings have to reach
 * `connect`. Without them, `strict-ssl=false` and `cafile` are read and then ignored, and a
 * registry behind an internal CA fails its handshake.
 * An explicit `ca` replaces Node's defaults. Include the roots Node exposes when adding custom CAs
 * and leave implicit trust settings alone otherwise.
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
									// Interrupting an Effect does not close a socket still
									// mid-handshake, and undici's own connect timeout is 10s. A
									// pending socket to an unreachable host keeps Node's event loop
									// alive after the run has printed its error.
									timeout: connectTimeoutFor(requestTimeoutMs),
									rejectUnauthorized: tls.rejectUnauthorized,
									...(tls.ca.length > 0
										? { ca: [...getCACertificates("default"), ...tls.ca] }
										: {}),
								},
							}),
					),
					(dispatcher) => Effect.promise(() => dispatcher.destroy()),
				),
			),
		),
	);

export const layerTransport: Layer.Layer<Transport> = Layer.succeed(Transport)({
	layerFor,
	canProbeRoot: true,
	readsEveryHeader: true,
	failureVisibility: TransportFailureVisibility.Detailed,
});
