import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const example = fileURLToPath(new URL("../examples/bundle.mjs", import.meta.url));
const unreachable = "http://127.0.0.1:9/simple";

function locate(command) {
	const args = ["-I", "-X", "utf8", "-c", "import sys; print(sys.executable)"];
	return execFileSync(command, args, { encoding: "utf8" }).trim();
}

function findPython() {
	try {
		return locate("python");
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
		return locate("python3");
	}
}

const python = findPython();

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
		const guide = await readFile(join(outDir, "IMPORT.md"), "utf8");
		const command = /`python -m pip install (--no-index(?: wheels\/\S+\.whl)+)`/.exec(guide);
		assert.ok(command, "IMPORT.md names each wheel");
		const args = command[1].split(" ");
		assert.deepEqual(args.slice(1).toSorted(), paths.toSorted());
		// Configured sources offer newer broken wheels, which fail the install if chosen.
		const decoys = join(dir, "decoys");
		await mkdir(decoys);
		await Promise.all(
			["markdown_it_py-3.0.1-py3-none-any.whl", "mdurl-0.1.3-py3-none-any.whl"].map((name) =>
				writeFile(join(decoys, name), "not a wheel"),
			),
		);
		const pipConfig = join(dir, "pip.ini");
		await writeFile(
			pipConfig,
			`[global]\nfind-links = ${decoys}\nindex-url = ${unreachable}\n`,
		);
		await writeFile(join(dir, "uv.toml"), `[pip]\nfind-links = [${JSON.stringify(decoys)}]\n`);
		const env = Object.fromEntries(
			Object.entries(process.env).filter(([key]) => !/^(UV|PIP)_/i.test(key)),
		);
		const options = {
			cwd: outDir,
			stdio: "inherit",
			env: {
				...env,
				PIP_CONFIG_FILE: pipConfig,
				PIP_FIND_LINKS: decoys,
				PIP_CACHE_DIR: join(dir, "cache"),
				UV_FIND_LINKS: decoys,
				UV_INDEX_URL: unreachable,
				UV_CACHE_DIR: join(dir, "cache"),
			},
		};
		const target = join(dir, "site");
		if (tool === "pip")
			execFileSync(python, ["-m", "pip", "install", ...args, "--target", target], options);
		else
			execFileSync(
				"uv",
				["pip", "install", "--offline", ...args, "--target", target, "--python", python],
				options,
			);
		const html = execFileSync(
			python,
			[
				"-I",
				"-S",
				"-c",
				"import sys; sys.path.insert(0, sys.argv[1]); import markdown_it, mdurl; print(markdown_it.MarkdownIt().render('[offline](./local)'))",
				target,
			],
			{ ...options, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
		);
		assert.equal(html.trim(), '<p><a href="./local">offline</a></p>');
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

await smoke("pip");
await smoke("uv");
