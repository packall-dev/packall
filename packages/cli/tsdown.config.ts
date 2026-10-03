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
		"node/index": "src/node/index.ts",
		// Keyed without `node/`, so the commands publish under `/bin/`.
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
		bin: { npmb: "./src/node/bins/npmb.ts", packall: "./src/node/bins/packall.ts" },
		// `./bin` is `packall` under the name it was first published as. An entry
		// file runs its command when loaded, so no subpath re-exports them together.
		customExports: (exports) => ({ ...exports, "./bin": exports["./bin/packall"] }),
	},
});
