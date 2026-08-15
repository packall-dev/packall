import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		name: "registry-npm",
		include: ["test/**/*.test.ts"],
		environment: "node",
	},
});
