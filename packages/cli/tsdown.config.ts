import { defineConfig } from "tsdown";

import baseTsConfig from "../../tsconfig.base.json" with { type: "json" };

const {
	compilerOptions: {
		customConditions: [devExports],
	},
} = baseTsConfig;

export default defineConfig({
	entry: ["src/index.ts", "src/bin.ts", "src/node/index.ts"],
	format: ["esm"],
	platform: "node",
	target: "node20",
	fixedExtension: false,
	clean: true,
	sourcemap: true,
	treeshake: true,
	dts: { sourcemap: true },
	exports: {
		devExports,
		legacy: true,
		bin: { npmb: "./src/bin.ts", packall: "./src/bin.ts" },
	},
});
