/**
 * Saying what actually went wrong on the wire.
 *
 * A failure before any HTTP response arrives reaches us as an `HttpClientError`
 * whose own message is `Transport error (GET https://…)` — true, and worth
 * nothing to the person reading it. Every fact that would end the investigation
 * is one or more `cause` links further down: `ENOTFOUND`, `ECONNREFUSED`,
 * `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`. Reporting the outermost message was a
 * bug that cost somebody an afternoon, because "unreachable" sends you to look
 * at a network that is working fine.
 *
 * Pure string and property work, deliberately: it has to run in a browser too,
 * and the walk is the part worth testing.
 */

/**
 * Stops the walk at a depth no honest cause chain reaches.
 *
 * Cycles are the real concern — `cause` is an ordinary property and nothing
 * stops it pointing back up the chain.
 */
const MAX_DEPTH = 8;

/**
 * Describes a transport failure as its innermost cause does.
 *
 * The code and the message together where both exist, because neither is
 * sufficient alone: `ENOTFOUND` does not say which host, and "unable to get
 * local issuer certificate" is not what anybody types into a search box.
 */
export const describeTransport = (cause: unknown): string => {
	const root = rootCause(cause);
	const code = errorCode(root);
	const message = root instanceof Error && root.message.length > 0 ? root.message : undefined;

	if (code !== undefined && message !== undefined) {
		return message.includes(code) ? message : `${code}: ${message}`;
	}
	return code ?? message ?? "connection failed";
};

/**
 * Advice that fits the failure, where the failure says enough to earn some.
 *
 * `undefined` leaves the general network/VPN/proxy line in place. A certificate
 * rejection is the one case worth splitting out: the generic advice is actively
 * misleading there — the network is fine, and no amount of looking at the VPN
 * will show otherwise.
 */
export const transportHint = (detail: string): string | undefined => {
	if (!isCertificateFailure(detail)) return undefined;

	return [
		"The registry's certificate was not trusted by this machine's store — which is",
		"usual for an internal CA. Point cafile in your .npmrc at your CA bundle, or set",
		"NODE_EXTRA_CA_CERTS. strict-ssl=false turns verification off entirely.",
	].join("\n  ");
};

/**
 * Whether a description names a TLS trust failure.
 *
 * Matched on the uppercase error codes rather than on prose: "certificate"
 * appears in plenty of messages that are not this, and the codes do not appear
 * in any that are not.
 */
const isCertificateFailure = (detail: string): boolean =>
	/\b(?:[A-Z0-9_]*CERT[A-Z0-9_]*|ERR_TLS[A-Z0-9_]*|ERR_SSL[A-Z0-9_]*)\b/.test(detail);

/**
 * The innermost cause, which is the one that knows something.
 *
 * `AggregateError` is followed as well as `cause`: a host that resolves to
 * several addresses fails once per address, and undici hands back the
 * collection. The first entry is representative — they are the same failure
 * against different addresses.
 */
const rootCause = (cause: unknown): unknown => {
	let current = cause;

	for (let depth = 0; depth < MAX_DEPTH; depth++) {
		if (!(current instanceof Error)) return current;

		const next = current.cause ?? firstAggregated(current);
		if (next === undefined || next === null || next === current) return current;

		current = next;
	}

	return current;
};

/** The first error inside an `AggregateError`, if that is what this is. */
const firstAggregated = (error: Error): unknown => {
	if (!("errors" in error)) return undefined;
	const errors = error.errors;
	return Array.isArray(errors) ? errors[0] : undefined;
};

/** A `code` property, if the value carries a usable one. */
const errorCode = (value: unknown): string | undefined => {
	if (typeof value !== "object" || value === null || !("code" in value)) return undefined;
	const code = value.code;
	return typeof code === "string" && code.length > 0 ? code : undefined;
};
