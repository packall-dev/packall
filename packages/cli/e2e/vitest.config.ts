import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		name: "cli-process",
		include: ["e2e/process.test.ts", "e2e/import.test.ts"],
	},
});
