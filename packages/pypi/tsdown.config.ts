import { defineConfig } from "tsdown";

import baseTsConfig from "../../tsconfig.base.json" with { type: "json" };

const {
	compilerOptions: {
		customConditions: [devExports],
	},
} = baseTsConfig;

export default defineConfig({
	entry: {
		index: "src/index.ts",
		"command/index": "src/command/index.ts",
		"node/index": "src/node/index.ts",
		"plugin/index": "src/plugin/index.ts",
		// Keyed without `node/`, so the command publishes under `/bin/`.
		"bin/*": "src/node/bins/*.ts",
	},
	format: ["esm"],
	platform: "node",
	target: "node22",
	fixedExtension: false,
	clean: true,
	sourcemap: true,
	treeshake: true,
	dts: { sourcemap: true },
	exports: {
		devExports,
		legacy: true,
		bin: { pypib: "./src/node/bins/pypib.ts" },
	},
});
