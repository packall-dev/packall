import { describe, expect, it } from "vitest";

import { connectTimeoutFor } from "../src/transport.js";

describe("connectTimeoutFor", () => {
	// Regression: this used to be wired straight to `--timeout`. A blackholed
	// host then held the socket — and Node's event loop — open for the whole
	// request ceiling, seconds *after* the run had already reported the registry
	// unreachable, which is indistinguishable from the hang being fixed here.
	it("caps a generous request timeout at the network ceiling", () => {
		expect(connectTimeoutFor(30_000)).toBe(10_000);
	});

	it("tightens when the caller asks for a shorter request timeout", () => {
		expect(connectTimeoutFor(1_000)).toBe(1_000);
	});
});
