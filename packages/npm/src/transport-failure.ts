/** `cause` can point back up its own chain, so the walk needs a limit. */
const MAX_DEPTH = 8;

/**
 * Describes a transport failure as its innermost cause does, with the code and the message where
 * both exist: `ENOTFOUND` names no host, and a message alone is hard to search for.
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
 * Advice that fits the failure. `undefined` leaves the general network, VPN and proxy line in
 * place, which would mislead for a rejected certificate.
 */
export const transportHint = (detail: string): string | undefined => {
	if (!isCertificateFailure(detail)) return undefined;

	return [
		"The registry's certificate was not trusted by this machine's store — which is",
		"usual for an internal CA. Point cafile in your .npmrc at your CA bundle, or set",
		"NODE_EXTRA_CA_CERTS. strict-ssl=false turns verification off entirely.",
	].join("\n  ");
};

/** Matched on the error codes, because "certificate" also appears in unrelated messages. */
const isCertificateFailure = (detail: string): boolean =>
	/\b(?:[A-Z0-9_]*CERT[A-Z0-9_]*|ERR_TLS[A-Z0-9_]*|ERR_SSL[A-Z0-9_]*)\b/.test(detail);

/**
 * The innermost cause. The outermost message is `Transport error (GET https://…)`, and the useful
 * fact, such as `ENOTFOUND` or `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`, sits one or more `cause` links
 * down.
 *
 * `AggregateError` is followed too: undici returns one when a host resolves to several addresses
 * and each fails. The first entry is representative.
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

const firstAggregated = (error: Error): unknown => {
	if (!("errors" in error)) return undefined;
	const errors = error.errors;
	return Array.isArray(errors) ? errors[0] : undefined;
};

const errorCode = (value: unknown): string | undefined => {
	if (typeof value !== "object" || value === null || !("code" in value)) return undefined;
	const code = value.code;
	return typeof code === "string" && code.length > 0 ? code : undefined;
};
