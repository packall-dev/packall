/**
 * TLS as a transport needs it: every CA already resolved to PEM text.
 *
 * `ca` is *additional* trust rather than a replacement for the system store,
 * which is what a corporate CA almost always means in practice.
 */
export type TlsSettings = {
	readonly rejectUnauthorized: boolean;
	readonly ca: ReadonlyArray<string>;
};

/** Verify against the system store and nothing else. */
/** How a backend names packall to the registries it asks, as its `user-agent` header. */
export const USER_AGENT = "packall (+https://www.npmjs.com/package/@packall/cli)";

export const strictTls: TlsSettings = { rejectUnauthorized: true, ca: [] };

/**
 * The ceiling on waiting for a network that may not be there.
 *
 * Deliberately the same as a registry backend's request default, so the tool
 * has *one* deadline rather than a family of them. An earlier split — 8s here
 * against a 30s request timeout — bought a faster failure when the request
 * ceiling was generous, but with both at ten seconds the gap only bought a
 * second number to explain, and a progress line counting towards a deadline
 * that was not the one documented in `--help`.
 */
export const DEFAULT_PREFLIGHT_TIMEOUT = 10_000;

/**
 * How long establishing a connection may take.
 *
 * This is a *transport* setting — the caller wires it into the HTTP client's
 * dispatcher — but the value belongs here, with the deadline it has to stay
 * consistent with.
 *
 * It matters that this is not left to undici's own default: an unanswered SYN
 * keeps the socket, and therefore Node's event loop, alive past the point where
 * the run has already reported the registry down — which is indistinguishable
 * from a hang. Tying it to the same ceiling as preflight means the socket dies
 * exactly when the run says it has.
 */
export const connectTimeoutFor = (requestTimeoutMs: number): number =>
	Math.min(DEFAULT_PREFLIGHT_TIMEOUT, requestTimeoutMs);
