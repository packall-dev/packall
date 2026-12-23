import { describe, expect, it } from "vitest";

import { describeTransport, transportHint } from "../src/transport-failure.js";
import { defined } from "./defined.js";

/** An error carrying a `code`, the way Node's own network errors do. */
const coded = (code: string, message: string, cause?: unknown): Error => {
	const error = new Error(message, cause === undefined ? undefined : { cause });
	return Object.assign(error, { code });
};

describe("describeTransport", () => {
	// Effect's message for a connection failure is `Transport error (GET https://…)`. The reason
	// sits one `cause` link down.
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

	it("does not repeat a code the message already carries", () => {
		expect(describeTransport(coded("ENOTFOUND", "getaddrinfo ENOTFOUND registry.corp"))).toBe(
			"getaddrinfo ENOTFOUND registry.corp",
		);
	});

	// undici returns an `AggregateError` when a host resolves to several addresses and each fails.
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
	// The generic advice about the network, VPN and proxy does not fit a rejected certificate.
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

	it("does not fire on the word alone", () => {
		expect(transportHint("the certificate authority was pleased")).toBeUndefined();
	});
});
