/**
 * Where the HTTP client comes from.
 *
 * A service rather than a layer, because the transport cannot be built until
 * `--timeout` has been parsed: on Node the deadline has to reach all the way
 * down into the connect phase, and that is a property of the dispatcher, not of
 * a request. So the composition root supplies a *way to make* a transport, and
 * the handler makes one once it knows the number.
 *
 * The implementations live outside this module — `./node` for undici, a
 * `fetch`-backed one in the browser — so nothing platform-specific is reachable
 * from the command's own graph.
 */
import * as Context from "effect/Context";
import type * as Layer from "effect/Layer";
import type * as HttpClient from "effect/unstable/http/HttpClient";

export declare namespace Transport {
	/** The HTTP backend. */
	export type Service = {
		/**
		 * A client whose waits are bounded by `requestTimeoutMs`.
		 *
		 * Implementations are expected to bound the *connect* phase too where the
		 * platform allows it. `fetch` does not, so a browser bounds whole requests
		 * and nothing finer; Node can and must — see `./node/transport.ts`.
		 */
		readonly layerFor: (requestTimeoutMs: number) => Layer.Layer<HttpClient.HttpClient>;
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
	};
}

/** Service tag for the HTTP backend. */
export class Transport extends Context.Service<Transport, Transport.Service>()(
	"@packall/cli/Transport",
) {}
