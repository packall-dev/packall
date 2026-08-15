import { defineConfig } from "tsdown";

export default defineConfig({
	// `node` is a second entry rather than part of the barrel: it pulls in
	// `node-tar`, and importing the engine has to stay safe in a browser.
	entry: ["src/index.ts", "src/node/index.ts"],
	format: ["esm"],
	platform: "node",
	target: "node20",
	clean: true,
	sourcemap: true,
	treeshake: true,

	// Declarations are emitted by `tsc -p tsconfig.build.json` in the `build`
	// script, not here.
	//
	// tsdown generates .d.ts through rolldown-plugin-dts, which imports the
	// `typescript` package and drives the TypeScript 5 compiler API (`ts.sys`,
	// `ts.createProgram`, `ts.factory`). TypeScript 7 dropped that API entirely
	// — its main entry point now exports only `{ version, versionMajorMinor }`,
	// with a new surface under `typescript/unstable/*`. The plugin therefore
	// reads `ts.sys.useCaseSensitiveFileNames` off `undefined` and throws before
	// the build starts.
	//
	// Revisit once rolldown-plugin-dts supports TypeScript 7.
	dts: false,
});
