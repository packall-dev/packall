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
export const strictTls: TlsSettings = { rejectUnauthorized: true, ca: [] };

/** The maximum default preflight and connection timeout, in milliseconds. Matches the request default. */
export const DEFAULT_PREFLIGHT_TIMEOUT = 10_000;

/** Caps the connection timeout at the lower of the request timeout and the default preflight ceiling. */
export const connectTimeoutFor = (requestTimeoutMs: number): number =>
	Math.min(DEFAULT_PREFLIGHT_TIMEOUT, requestTimeoutMs);
