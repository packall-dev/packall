import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		projects: ["packages/*", "apps/*"],
		coverage: {
			provider: "v8",
			reporter: ["text", "lcov"],
			// `apps/web/src` is measured too — its 97 tests cover the browser
			// layers, the line editor and the share-link codec, and leaving it out
			// reported a number that described three quarters of the repo.
			//
			// `.ts` only, deliberately. The app's testing strategy is the one
			// stated in `apps/web/vitest.config.ts`: the pure parts are tested in
			// a node environment and anything needing a browser is kept to a
			// component. Measuring `.tsx` would count code there is no harness for
			// against a number that could then never improve.
			include: ["packages/*/src/**/*.ts", "apps/web/src/**/*.ts"],
			exclude: [
				"packages/*/src/**/index.ts",
				"packages/cli/src/node/bins/*.ts",
				"apps/web/src/routeTree.gen.ts",
				// Vendored shadcn, like the lint override for the same directory.
				"apps/web/src/ui/**",
			],
		},
	},
});
