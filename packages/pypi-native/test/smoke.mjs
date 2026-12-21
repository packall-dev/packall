import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const example = fileURLToPath(new URL("../examples/bundle.mjs", import.meta.url));
const requirement = "markdown-it-py==3.0.0";
async function smoke(tool) {
	const dir = await mkdtemp(join(tmpdir(), "packall-install-"));
	try {
		const outDir = join(dir, "bundle");
		const report = JSON.parse(
			execFileSync(process.execPath, [example, tool, outDir], {
				encoding: "utf8",
				stdio: ["ignore", "pipe", "inherit"],
			}),
		);
		const { files } = JSON.parse(await readFile(join(outDir, "bundle-files.json"), "utf8"));
		const paths = files.map((file) => file.path);
		assert.ok(paths.some((path) => /^wheels\/markdown_it_py-3\.0\.0-.*\.whl$/.test(path)));
		assert.ok(paths.some((path) => /^wheels\/mdurl-.*\.whl$/.test(path)));
		const warnings = new Set(report.warnings.map((warning) => warning.message));
		for (const [index, file] of files.entries()) {
			assert.equal(file.verified, false, file.path);
			const message = `pypi-native file ${index + 1} could not be verified (no checksum)`;
			assert.ok(warnings.has(message), file.path);
		}
		const target = join(dir, "site");
		const env = Object.fromEntries(
			Object.entries(process.env).filter(([key]) => !/^(UV|PIP)_/i.test(key)),
		);
		const options = {
			cwd: dir,
			stdio: "inherit",
			env: {
				...env,
				PIP_CONFIG_FILE: process.platform === "win32" ? "nul" : devNull,
				UV_CACHE_DIR: join(dir, "cache"),
				PIP_CACHE_DIR: join(dir, "cache"),
			},
		};
		const install = [
			"install",
			"--no-index",
			"--find-links",
			join(outDir, "wheels"),
			"--target",
			target,
			requirement,
		];
		if (tool === "pip")
			execFileSync(
				"python",
				[
					"-I",
					"-m",
					"pip",
					"--disable-pip-version-check",
					"--no-cache-dir",
					...install,
					"--ignore-installed",
				],
				options,
			);
		else
			execFileSync(
				"uv",
				[
					"pip",
					"--offline",
					"--no-config",
					"--no-python-downloads",
					"--no-cache",
					...install,
					"--python",
					"python",
				],
				options,
			);
		execFileSync(
			"python",
			[
				"-I",
				"-S",
				"-c",
				"import sys; sys.path.insert(0, sys.argv[1]); import markdown_it, mdurl; print(markdown_it.MarkdownIt().render('[offline](./local)'))",
				target,
			],
			options,
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
await smoke("pip");
await smoke("uv");
