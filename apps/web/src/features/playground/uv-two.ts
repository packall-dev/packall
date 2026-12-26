import { Plugin, Setting } from "@packall/plugin";
import { forbidden, inspect } from "./inspect";
import type { Scenario } from "./scenario";

const uv = Plugin.make({
	id: "uv",
	version: "2.0.0",
	description: "Example Python manager",
	settings: {
		frozen: Setting.Boolean.pipe(
			Setting.withDefault(false),
			Setting.withDescription("Require a frozen lockfile"),
		),
	},
	capabilities: ["plan"],
	experimental: [{ id: "native", capabilities: ["plan"], settings: ["frozen"] }],
	prepareBundle: forbidden,
});

export function propose(scenario: Scenario) {
	return inspect(scenario, uv);
}
