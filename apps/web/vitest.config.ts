import { fileURLToPath } from "node:url";

import { defaultClientConditions } from "vite";
import { defineConfig } from "vitest/config";

import baseTsConfig from "../../tsconfig.base.json" with { type: "json" };

const {
	compilerOptions: { customConditions },
} = baseTsConfig;

export default defineConfig({
	test: {
		name: "web",
		// Root coverage and watch runs skip Turbo. Read the generator's inputs in memory.
		alias: [
			{
				find: /^.*\/generated\/runner-icons\.json$/,
				replacement: fileURLToPath(
					new URL("./scripts/icons/selection.ts", import.meta.url),
				),
			},
		],
		include: ["test/**/*.test.{ts,tsx,mjs}"],
		// The shell is pure — a line editor, a tokenizer and a flag filter. What
		// needs a browser is the terminal it drives, and that is the part this
		// app keeps to a component.
		environment: "node",
	},
	resolve: {
		tsconfigPaths: true,
		conditions: [...customConditions, ...defaultClientConditions],
	},
	ssr: {
		resolve: {
			conditions: [...customConditions, "module", "node", "development|production"],
		},
	},
});
