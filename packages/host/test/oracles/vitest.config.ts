import { defineConfig } from "vitest/config";

import host from "../../vitest.config.js";

export default defineConfig({
	root: import.meta.dirname,
	ssr: host.ssr,
	test: {
		include: ["*.oracle.ts"],
		maxWorkers: 1,
	},
});
