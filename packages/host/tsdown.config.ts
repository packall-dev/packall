import { defineConfig } from "tsdown";

import baseTsConfig from "../../tsconfig.base.json" with { type: "json" };

const {
	compilerOptions: {
		customConditions: [devExports],
	},
} = baseTsConfig;

export default defineConfig({
	entry: ["src/index.ts", "src/browser/index.ts", "src/cli/index.ts", "src/node/index.ts"],
	format: ["esm"],
	platform: "node",
	target: "node22",
	fixedExtension: false,
	clean: true,
	sourcemap: true,
	treeshake: true,
	dts: { sourcemap: true },
	exports: { devExports, legacy: true },
});
