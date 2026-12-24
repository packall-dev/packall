import { Plugin } from "@packall/plugin";
import { forbidden, inspect } from "./inspect";
import type { Scenario } from "./scenario";

const uv = Plugin.make({
	id: "uv",
	version: "1.0.0",
	description: "Example Python manager",
	capabilities: ["plan"],
	experimental: [{ id: "native", capabilities: ["plan"] }],
	prepareBundle: forbidden,
});

export function propose(scenario: Scenario) {
	return inspect(scenario, uv);
}
