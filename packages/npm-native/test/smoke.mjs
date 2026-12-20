import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const example = fileURLToPath(new URL("../examples/bundle.mjs", import.meta.url));

async function smoke(manager) {
	const root = await mkdtemp(join(tmpdir(), "packall-offline-"));
	let connections = 0;
	const registry = createServer((socket) => {
		connections++;
		socket.destroy();
	});
	try {
		const cwd = join(root, "bundle");
		execFileSync(process.execPath, [example, manager, cwd], { stdio: "inherit" });
		const { files } = JSON.parse(await readFile(join(cwd, "bundle-files.json"), "utf8"));
		const odd = "is-odd/-/is-odd-3.0.1.tgz";
		const number = "is-number/-/is-number-6.0.0.tgz";
		assert.deepEqual(files.map((file) => file.path).toSorted(), [number, odd]);
		assert.ok(files.every((file) => file.verified));
		registry.listen(0, "127.0.0.1");
		await once(registry, "listening");
		const url = "http://127.0.0.1:" + registry.address().port;
		// The consumer supplies its own project. Pin the transitive edge to the transferred archive.
		await writeFile(
			join(cwd, "package.json"),
			JSON.stringify({
				private: true,
				dependencies: { "is-odd": "file:" + odd },
				overrides: { "is-number": "file:" + number },
			}),
		);
		const command = [
			"install",
			"--offline",
			"--cache=./empty-cache",
			"--no-audit",
			"--no-fund",
			"--ignore-scripts",
			"--registry=" + url,
		];
		const windows = process.platform === "win32";
		await promisify(execFile)(
			windows ? "cmd.exe" : "npm",
			windows ? ["/d", "/c", "npm", ...command] : command,
			{ cwd, env: { ...process.env, npm_config_update_notifier: "false" } },
		);
		assert.equal(connections, 0);
		execFileSync(
			process.execPath,
			["-e", "require('node:assert/strict').equal(require('is-odd')(3),true)"],
			{ cwd },
		);
		process.stdout.write(manager + " archives installed and ran offline\n");
	} finally {
		registry.close();
		await rm(root, { recursive: true, force: true, maxRetries: 3 });
	}
}
for (const manager of ["npm", "pnpm", "bun", "upm"]) {
	// oxlint-disable-next-line no-await-in-loop -- Run one real manager at a time.
	await smoke(manager);
}
