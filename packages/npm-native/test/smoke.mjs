import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const example = fileURLToPath(new URL("../examples/bundle.mjs", import.meta.url));
const installs = {
	npm: {
		args: [
			"install",
			"--offline",
			"--install-links",
			"--ignore-scripts",
			"--no-audit",
			"--no-fund",
		],
		cache: ["--cache=./empty-cache"],
	},
	pnpm: {
		args: [
			"install",
			"--offline",
			"--config.node-linker=hoisted",
			"--ignore-scripts",
			"--no-frozen-lockfile",
		],
		cache: ["--store-dir=./empty-store", "--config.cache-dir=./empty-cache"],
	},
	bun: {
		args: ["install", "--ignore-scripts", "--linker", "hoisted"],
		cache: ["--cache-dir=./empty-cache"],
	},
};

async function smoke(manager, { args, cache }) {
	const root = await mkdtemp(join(tmpdir(), "packall-offline-"));
	let connections = 0;
	const registry = createServer((socket) => {
		connections++;
		socket.destroy();
	});
	try {
		const cwd = join(root, "project");
		execFileSync(process.execPath, [example, manager, cwd], { stdio: "inherit" });
		const report = await readFile(join(cwd, "bundle-files.json"), "utf8");
		assert.ok(report.includes("vendor/is-number/package.json"));
		const guide = await readFile(join(cwd, "IMPORT.md"), "utf8");
		assert.equal(/run `([^`]+)`/.exec(guide)?.[1], [manager, ...args].join(" "));
		registry.listen(0, "127.0.0.1");
		await once(registry, "listening");
		const url = "http://127.0.0.1:" + registry.address().port;
		const command = [...args, ...cache, "--registry=" + url];
		const windows = process.platform === "win32";
		await promisify(execFile)(
			windows ? "cmd.exe" : manager,
			windows ? ["/d", "/c", manager, ...command] : command,
			{
				cwd,
				env: {
					...process.env,
					npm_config_registry: url,
					npm_config_update_notifier: "false",
					BUN_INSTALL_CACHE_DIR: join(cwd, "empty-cache"),
				},
			},
		);
		assert.equal(connections, 0, manager + " tried to reach the registry");
		execFileSync(
			process.execPath,
			["-e", "require('node:assert/strict').equal(require('is-odd')(3),true)"],
			{ cwd },
		);
		process.stdout.write(manager + " installed and ran is-odd offline\n");
	} finally {
		registry.close();
		await rm(root, { recursive: true, force: true, maxRetries: 3 });
	}
}

for (const [manager, install] of Object.entries(installs)) {
	// oxlint-disable-next-line no-await-in-loop -- Run one real installer at a time.
	await smoke(manager, install);
}
