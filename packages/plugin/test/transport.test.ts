import { expect, it } from "vitest";

import { Transport } from "../src/index.js";

// The key is the service's identity: a layer built under another key satisfies
// no plugin that asks for this one.
it("names the service after the package that owns it", () => {
	expect(Transport.key).toBe("@packall/plugin/Transport");
});
