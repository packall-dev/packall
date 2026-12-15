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
	dts: { sourcemap: true, tsconfig: "tsconfig.build.json" },
	exports: {
		devExports,
		legacy: true,
		bin: { packall: "./src/node/bins/packall.ts" },
		// `./bin` is `packall` under the name it was first published as. An entry
		// file runs its command when loaded, so no subpath re-exports it.
		customExports: (exports) => ({
			...exports,
			"./bin": exports["./bin/packall"],
			"./packall.config.schema.json": "./packall.config.schema.json",
		}),
	},
});
