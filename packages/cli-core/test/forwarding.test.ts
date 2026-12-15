import { expect, it } from "vitest";

import { runCommand as run } from "@packall/host/cli";
import { runCommand } from "../src/index.js";

it("forwards browser invocations to the host", () => {
	expect(runCommand).toBe(run);
});
