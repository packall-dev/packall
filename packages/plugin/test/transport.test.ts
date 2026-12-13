import { expect, it } from "vitest";

import { Transport } from "../src/index.js";

// A host that provides the service under its old key still satisfies a plugin
// that asks for it here.
it("keeps the service key the CLI first gave it", () => {
	expect(Transport.key).toBe("@packall/cli-core/Transport");
});
