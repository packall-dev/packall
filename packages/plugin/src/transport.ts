import * as Context from "effect/Context";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Layer from "effect/Layer";

import type { TlsSettings, TransportFailureVisibility } from "@packall/core";

export declare namespace Transport {
	/**
	 * Everything that has to be settled before a transport can exist.
	 *
	 * Both members are here for the same reason: they are properties of the
	 * *connection*, not of a request, so neither can be applied after the fact by
	 * a caller holding a client. `tls` in particular is the whole reason this
	 * takes an object — the trust an ecosystem's configuration names, such as
	 * `strict-ssl` and `cafile` in an `.npmrc`, is worth nothing unless it
	 * reaches the thing that opens the socket.
	 */
	export type Options = {
		readonly requestTimeoutMs: number;
		readonly tls: TlsSettings;
	};

	export type Service = {
		/**
		 * A client for one backend's requests, built from the connection settings
		 * in `options`.
		 *
		 * The client puts no deadline on a request. A backend races each request
		 * against `requestTimeoutMs` itself, as npm's and PyPI's registries do.
		 *
		 * Where the platform allows it, the client applies `tls` and bounds the
		 * connect phase. On Node it stops connecting after the lower of
		 * `requestTimeoutMs` and the default preflight ceiling. A browser's
		 * `fetch` allows neither, so in a page both options are ignored and the
		 * browser's own trust store applies.
		 */
		readonly layerFor: (options: Options) => Layer.Layer<HttpClient.HttpClient>;
		/**
		 * Whether a bare `GET` of the registry root works as a reachability probe.
		 *
		 * True on Node, where preflight is worth having: it is what turns a dead
		 * VPN into a named error before any real work starts.
		 *
		 * False in a browser, and not as a simplification — `registry.npmjs.org/`
		 * answers 200 but sends no `access-control-allow-origin`, while every path
		 * beneath it does. So the probe fails for a reason that has nothing to do
		 * with whether the registry is reachable, and reporting it as unreachable
		 * would be a lie that sends somebody looking at their network. Skipping it
		 * costs little there: `fetch` rejects promptly on a real network failure,
		 * and every request is bounded anyway.
		 */
		readonly canProbeRoot: boolean;
		/**
		 * Whether every header of a response can be read.
		 *
		 * True on Node. False in a browser, which hands a page only the headers
		 * the server exposes, and `registry.npmjs.org` exposes none, so the
		 * `Content-Range` a size probe reads never arrives there.
		 */
		readonly readsEveryHeader: boolean;
		/** How much diagnostic information survives when a request rejects. */
		readonly failureVisibility: TransportFailureVisibility;
	};
}

/**
 * Service tag for the HTTP backend.
 *
 * A service handing back a *factory* rather than a layer, because the client
 * cannot be built until `--timeout` has been parsed: on Node the deadline has
 * to reach into the connect phase, which is a property of the dispatcher and
 * not of a request. The composition root supplies a way to make a transport,
 * and the handler makes one once it knows the number.
 */
export class Transport extends Context.Service<Transport, Transport.Service>()(
	// Kept from when `@packall/cli-core` defined the service, so a host that
	// provides it under this key still satisfies every plugin.
	"@packall/cli-core/Transport",
) {}
