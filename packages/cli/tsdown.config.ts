import { defineConfig } from "tsdown";

export default defineConfig({
	// `node` is a separate entry for the same reason `@packall/core/node` is:
	// importing the command must stay safe in a browser.
	entry: ["src/index.ts", "src/bin.ts", "src/node/index.ts"],
	format: ["esm"],
	platform: "node",
	target: "node20",
	clean: true,
	sourcemap: true,
	treeshake: true,

	// See packages/core/tsdown.config.ts — declarations come from `tsc`, because
	// rolldown-plugin-dts needs the TypeScript 5 compiler API that TypeScript 7
	// no longer ships.
	dts: false,

	// `npmb` has to be directly executable after `npm i -g`.
	outputOptions: {
		banner: (chunk) => (chunk.name === "bin" ? "#!/usr/bin/env node\n" : ""),
	},
});
