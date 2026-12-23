import * as Context from "effect/Context";
import type * as HttpClient from "effect/http/HttpClient";
import type * as Layer from "effect/Layer";

import type { TlsSettings, TransportFailureVisibility } from "@packall/core";

export declare namespace Transport {
	/**
	 * What has to be settled before a transport can exist. Both are properties of the connection
	 * rather than of a request. `tls` carries the trust an ecosystem's configuration names, such as
	 * `strict-ssl` and `cafile` in an `.npmrc`.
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
		 * True on Node, where it reports an unreachable registry before any work starts. False in a
		 * browser: `registry.npmjs.org/` sends no `access-control-allow-origin`, while every path
		 * beneath it does, so the probe would report a reachable registry as unreachable.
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
		readonly failureVisibility: TransportFailureVisibility;
	};
}

/**
 * The HTTP backend. It hands back a factory rather than a layer, because on Node `--timeout` bounds
 * the connect phase and so has to be parsed before the client is built.
 */
export class Transport extends Context.Service<Transport, Transport.Service>()(
	"@packall/plugin/Transport",
) {}
