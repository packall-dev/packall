import { describe, expect, it } from "vitest";

import { describeTransport, transportHint } from "../src/transport-failure.js";
import { defined } from "./defined.js";

/** An error carrying a `code`, the way Node's own network errors do. */
const coded = (code: string, message: string, cause?: unknown): Error => {
	const error = new Error(message, cause === undefined ? undefined : { cause });
	return Object.assign(error, { code });
};

describe("describeTransport", () => {
	// The bug this exists for. Effect's own message for a connection failure is
	// `Transport error (GET https://…)`, which is true and says nothing; the
	// reason is one `cause` link further down. Reporting the outer message sent
	// somebody to check a network that was working.
	it("reports the cause rather than the wrapper", () => {
		const wrapper = new Error("Transport error (GET https://registry.corp/)", {
			cause: coded(
				"UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
				"unable to get local issuer certificate",
			),
		});

		expect(describeTransport(wrapper)).toBe(
			"UNABLE_TO_GET_ISSUER_CERT_LOCALLY: unable to get local issuer certificate",
		);
	});

	it("walks the whole chain", () => {
		const wrapper = new Error("outer", {
			cause: new Error("middle", { cause: coded("ECONNREFUSED", "connect ECONNREFUSED") }),
		});

		expect(describeTransport(wrapper)).toBe("connect ECONNREFUSED");
	});

	// A code already present in the message is not repeated — `ECONNREFUSED:
	// connect ECONNREFUSED 10.0.0.1:443` reads like a stutter and is one.
	it("does not repeat a code the message already carries", () => {
		expect(describeTransport(coded("ENOTFOUND", "getaddrinfo ENOTFOUND registry.corp"))).toBe(
			"getaddrinfo ENOTFOUND registry.corp",
		);
	});

	// A host resolving to several addresses fails once per address, and undici
	// hands back the collection. They are the same failure, so the first is
	// representative — and far better than "connection failed".
	it("descends into an AggregateError", () => {
		const aggregate = new AggregateError(
			[coded("ECONNREFUSED", "connect ECONNREFUSED 10.0.0.1:443")],
			"",
		);

		expect(describeTransport(aggregate)).toBe("connect ECONNREFUSED 10.0.0.1:443");
	});

	it("survives a cause that points back up the chain", () => {
		const error = new Error("looping");
		error.cause = error;

		expect(describeTransport(error)).toBe("looping");
	});

	it("falls back when there is nothing to report", () => {
		expect(describeTransport(undefined)).toBe("connection failed");
		expect(describeTransport(new Error(""))).toBe("connection failed");
	});

	it("reports a bare code when the message is empty", () => {
		expect(describeTransport(coded("ECONNRESET", ""))).toBe("ECONNRESET");
	});
});

describe("transportHint", () => {
	// The generic advice — check your network, VPN and proxy — is actively wrong
	// for a rejected certificate: all three are fine, and the fix is in .npmrc.
	it.each([
		"UNABLE_TO_GET_ISSUER_CERT_LOCALLY: unable to get local issuer certificate",
		"SELF_SIGNED_CERT_IN_CHAIN: self signed certificate in chain",
		"DEPTH_ZERO_SELF_SIGNED_CERT: self signed certificate",
		"ERR_TLS_CERT_ALTNAME_INVALID: hostname/IP does not match",
	])("offers the certificate advice for %s", (detail) => {
		expect(defined(transportHint(detail))).toContain("cafile");
	});

	it("leaves the general advice in place for an ordinary network failure", () => {
		expect(transportHint("getaddrinfo ENOTFOUND registry.corp")).toBeUndefined();
		expect(transportHint("request timed out after 10000ms")).toBeUndefined();
	});

	// Matched on codes rather than prose, because "certificate" turns up in
	// messages that have nothing to do with trust.
	it("does not fire on the word alone", () => {
		expect(transportHint("the certificate authority was pleased")).toBeUndefined();
	});
});
