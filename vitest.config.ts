import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		projects: ["packages/*", "apps/*", "scripts"],
		coverage: {
			provider: "v8",
			reporter: ["text", "lcov"],
			// `.ts` only. The web tests run in a node environment, and what needs a browser is kept
			// to a component.
			include: ["packages/*/src/**/*.ts", "apps/web/src/**/*.ts"],
			exclude: [
				"packages/*/src/**/index.ts",
				"packages/*/src/node/bins/*.ts",
				"apps/web/src/routeTree.gen.ts",
				// Vendored shadcn, like the lint override for the same directory.
				"apps/web/src/ui/**",
			],
		},
	},
});
