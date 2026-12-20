import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { NodeCrypto, NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Layout } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { Host } from "@packall/host";
import { layerTransport } from "@packall/host/node";
import { layerNpmrc } from "@packall/npm/node";
import { npmPlugin } from "@packall/npm/plugin";
import { pypiNativePlugin } from "@packall/pypi-native/node";
import { pypiPlugin } from "@packall/pypi/plugin";

const [, , tool, destination] = process.argv;
if (!["pip", "uv"].includes(tool) || !destination)
	throw new Error("Usage: node example.mjs <pip|uv> <new-directory>");
const host = Host.make({
	toolVersion: "example",
	default: "npm",
	experimentalPolicy: "deny",
	plugins: [
		["npm", npmPlugin],
		["pypi", pypiPlugin, { experimental: true }],
		["pypi-native", pypiNativePlugin, { experimental: true }],
	],
});
const requirement = "markdown-it-py==3.0.0";
const outDir = resolve(destination);
const run = host.bundle({
	specs: [`pypi-native:${requirement}`],
	experimental: ["pypi-native"],
	options: { "pypi-native": { tool } },
	layout: Layout.Dir,
	report: "files",
	outDir,
	onEvent(event) {
		if (event.kind === "warning") process.stderr.write(event.message + "\n");
	},
});
const controller = new AbortController();
process.once("SIGINT", () => controller.abort());
const report = await Effect.runPromise(
	run.pipe(
		Effect.provide(
			Layer.mergeAll(
				NodeServices.layer,
				NodeCrypto.layerDigest,
				layerArchiver,
				layerTransport,
				layerNpmrc,
			),
		),
	),
	{ signal: controller.signal },
);
process.stdout.write(JSON.stringify(report.files) + "\n");

const dir = await mkdtemp(join(tmpdir(), "packall-install-"));
try {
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
