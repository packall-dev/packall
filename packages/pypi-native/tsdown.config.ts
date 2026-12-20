import { defineConfig } from "tsdown";

export default defineConfig({
	entry: { "node/index": "src/node/index.ts" },
	format: ["esm"],
	platform: "node",
	target: "node22",
	fixedExtension: false,
	clean: true,
	sourcemap: true,
	treeshake: true,
	dts: { sourcemap: true },
});
