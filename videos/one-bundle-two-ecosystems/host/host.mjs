import { Host } from "@packall/host";
import { npmPlugin } from "@packall/npm/plugin";
import { pypiPlugin } from "@packall/pypi/plugin";
import { acmePlugin } from "./acme-plugin.mjs";

export const host = Host.make({
	toolVersion: "1.0.0",
	default: "npm",
	plugins: [
		["npm", npmPlugin],
		["pypi", pypiPlugin],
		["acme", acmePlugin],
	],
});
