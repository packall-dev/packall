import { defineConfig } from "vitest/config";

import baseTsConfig from "../../tsconfig.base.json" with { type: "json" };

const {
	compilerOptions: { customConditions },
} = baseTsConfig;

export default defineConfig({
	test: {
		name: "web",
		include: ["test/**/*.test.{ts,tsx}"],
		// The shell is pure — a line editor, a tokenizer and a flag filter. What
		// needs a browser is the terminal it drives, and that is the part this
		// app keeps to a component.
		environment: "node",
	},
	resolve: {
		tsconfigPaths: true,
	},
	ssr: {
		resolve: {
			conditions: [...customConditions, "module", "node", "development|production"],
		},
	},
});
