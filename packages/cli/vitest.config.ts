import { defineConfig } from "vitest/config";

import baseTsConfig from "../../tsconfig.base.json" with { type: "json" };

const {
	compilerOptions: { customConditions },
} = baseTsConfig;

export default defineConfig({
	test: {
		name: "cli",
		include: ["test/**/*.test.ts", "e2e/**/*.test.ts"],
		// Turbo runs these against fresh binaries. Watch and coverage use source only.
		exclude: ["e2e/process.test.ts", "e2e/import.test.ts"],
		environment: "node",
	},
	ssr: {
		resolve: {
			conditions: [...customConditions, "module", "node", "development|production"],
		},
	},
});
