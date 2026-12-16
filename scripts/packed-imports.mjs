import { execFileSync } from "node:child_process";
import { isBuiltin } from "node:module";
import { isAbsolute } from "node:path";

import { buildSync } from "esbuild";

const backend = /^@packall\/(core|npm|pypi|registry-npm)(\/node)?$/;
const cli = /^(@packall\/(cli|host\/(cli|node)|[^/]+\/command)|effect\/cli)(\/|$)/;
const nodeOnly = (path) => isBuiltin(path) || /^@packall\/[^/]+\/node$/.test(path);
const hostOrPlugin = /^@packall\/(host|plugin|[^/]+\/plugin)$/;

function checkDependencies(entry, platform, dependencies) {
	const forbid = (matches, reason) => {
		const dependency = dependencies.find(matches);
		if (dependency) throw new Error(`${entry} ${reason} through ${dependency}`);
	};
	if (platform === "browser") forbid(nodeOnly, "reaches Node");
	if (backend.test(entry)) forbid((path) => hostOrPlugin.test(path), "loads a host or plugin");
	if (!cli.test(entry)) forbid((path) => cli.test(path), "loads CLI code");
}

function bundle(project, entry, platform) {
	const { metafile } = buildSync({
		absWorkingDir: project,
		entryPoints: [entry],
		bundle: true,
		platform,
		format: "esm",
		outfile: "bundle.mjs",
		// Prevent esbuild's browser default from replacing process.env.NODE_ENV.
		define: { process: "process" },
		metafile: true,
	});
	// Check all resolved imports, even when tree shaking dropped them from the output.
	const dependencies = Object.entries(metafile.inputs).flatMap(([file, { imports }]) => {
		if (isAbsolute(file) || file.startsWith("../")) {
			throw new Error(`${entry} resolved ${file} outside the clean install`);
		}
		return imports.map(({ original, path }) => original ?? path);
	});
	checkDependencies(entry, platform, dependencies);
}

// Each entry gets a fresh module cache. Only a host building a Tty may install
// the platform shim, so check that importing the bundle leaves process absent.
const load = `delete globalThis.process;
await import("./bundle.mjs");
if ("process" in globalThis) throw new Error("Import installed a process shim");`;

export function checkPackedImports(project, specifiers) {
	for (const entry of specifiers) {
		if (backend.test(entry)) bundle(project, entry, "node");
		if (entry.endsWith("/node")) continue;

		bundle(project, entry, "browser");
		execFileSync(process.execPath, ["--input-type=module", "--eval", load, entry], {
			cwd: project,
			stdio: "inherit",
		});
		console.log(`browser import of ${entry} succeeded without process`);
	}
}
