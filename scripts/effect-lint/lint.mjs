import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

const require = createRequire(import.meta.url);
const manifestPath = require.resolve("@effect/tsgo/package.json");
const manifest = require(manifestPath);
const wrapper = join(dirname(manifestPath), manifest.bin["effect-tsgo"]);
const root = resolve(import.meta.dirname, "../..");

// The wrapper resolves Oxlint from its working directory. Oxlint rejects ".."
// in input paths, so pass the repository root as an absolute path.
const { error, status } = spawnSync(
	process.execPath,
	[
		wrapper,
		"oxlint",
		"--config",
		join(root, "oxlint-effect.json"),
		"--ignore-path",
		join(root, ".gitignore"),
		...process.argv.slice(2),
		root,
	],
	{ cwd: import.meta.dirname, stdio: "inherit" },
);

if (error) throw error;
process.exitCode = status ?? 1;
