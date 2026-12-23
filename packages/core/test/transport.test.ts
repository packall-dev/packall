import { describe, expect, it } from "vitest";

import { connectTimeoutFor } from "../src/transport.js";

describe("connectTimeoutFor", () => {
	// Bound to `--timeout` alone, an unreachable host would hold the socket and Node's event loop
	// open after the run had reported it.
	it("caps a generous request timeout at the network ceiling", () => {
		expect(connectTimeoutFor(30_000)).toBe(10_000);
	});

	it("tightens when the caller asks for a shorter request timeout", () => {
		expect(connectTimeoutFor(1_000)).toBe(1_000);
	});
});
