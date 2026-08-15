import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		name: "web",
		include: ["test/**/*.test.ts"],
		// The shell is pure — a line editor, a tokenizer and a flag filter. What
		// needs a browser is the terminal it drives, and that is the part this
		// app keeps to a component.
		environment: "node",
	},
	resolve: {
		// Declared here rather than read from `tsconfig.json` as the Vite config
		// does: Vitest brings its own Vite, which is a major version behind the
		// one the app builds with and has no `resolve.tsconfigPaths`.
		alias: { "@": `${import.meta.dirname}/src` },
	},
});
