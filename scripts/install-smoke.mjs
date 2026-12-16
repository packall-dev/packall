import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { checkPackedImports } from "./packed-imports.mjs";

// Check each package in the first clean project that installs it. Core shares
// plugin's project, and each ecosystem gets its own install before the CLI.
const installs = [
	["core", "plugin"],
	["core", "plugin", "host"],
	["core", "plugin", "host", "npm"],
	["core", "plugin", "host", "pypi"],
	["core", "plugin", "host", "npm", "pypi", "cli"],
	["core", "plugin", "host", "npm", "registry-npm"],
];

// Provides each runtime's transport and looks the service up through
// `@packall/plugin`, as a plugin does.
const hostServices = `import * as Effect from "effect/Effect";
import { layerTransport as browser } from "@packall/host/browser";
import { Tty } from "@packall/host/cli";
import { layerTransport as node } from "@packall/host/node";
import { Transport } from "@packall/plugin";

const lookup = (layer) =>
	Effect.runSync(Effect.provide(Effect.gen(function* () { return yield* Transport; }), layer));
if (lookup(browser).canProbeRoot !== false) throw new Error("the browser transport did not answer");
if (lookup(node).canProbeRoot !== true) throw new Error("the Node transport did not answer");
if (Transport.key !== "@packall/plugin/Transport") throw new Error(Transport.key);
if (Tty.key !== "@packall/host/Tty") throw new Error(Tty.key);
`;

// The shell takes one command line, so a path with a space is quoted here.
const commandLine = (command, args) =>
	[command, ...args].map((arg) => (arg.includes(" ") ? `"${arg}"` : arg)).join(" ");

// Errors reach the terminal through the inherited stderr; stdout is captured and returned.
const run = (command, args, cwd) => {
	const options = { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] };
	// `npm` and `pnpm` are `.cmd` shims on Windows, which only a shell can start.
	const result =
		process.platform === "win32"
			? spawnSync(commandLine(command, args), { ...options, shell: true })
			: spawnSync(command, args, options);
	if (result.status !== 0) {
		throw new Error(`${commandLine(command, args)} exited with ${result.status}`);
	}
	return result.stdout;
};

const packages = readdirSync("packages").filter((name) =>
	existsSync(join("packages", name, "package.json")),
);
assert.deepEqual(new Set(installs.flat()), new Set(packages), "Smoke every workspace package");
const root = await mkdtemp(join(tmpdir(), "packall-install-smoke-"));
try {
	// `pnpm pack` rewrites `workspace:*` and applies `publishConfig`, as publishing does.
	const tarballs = new Map();
	for (const name of packages) {
		const destination = join(root, "tarballs", name);
		run("pnpm", ["pack", "--pack-destination", destination], join("packages", name));
		const [tarball] = readdirSync(destination);
		tarballs.set(name, join(destination, tarball));
	}

	const projects = new Map();
	for (const names of installs) {
		const name = names.at(-1);
		const project = join(root, "projects", name);
		mkdirSync(project, { recursive: true });
		writeFileSync(join(project, "package.json"), JSON.stringify({ private: true }));
		const files = names.map((each) => tarballs.get(each));
		// A clean npm install exercises the dependency ranges consumers resolve.
		// With `--engine-strict` a dependency whose `engines` rejects this Node fails
		// the install, where npm would otherwise warn and carry on.
		run("npm", ["install", "--engine-strict", "--no-audit", "--no-fund", ...files], project);

		for (const each of names) {
			if (!projects.has(each)) projects.set(each, project);
		}
	}

	for (const [name, project] of projects) {
		const { name: packageName, exports: sourceExports } = JSON.parse(
			readFileSync(join("packages", name, "package.json"), "utf8"),
		);
		const installed = join(project, "node_modules", ...packageName.split("/"));
		const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
		assert.deepEqual(
			new Set(Object.keys(manifest.exports)),
			new Set(Object.keys(sourceExports)),
			`Packed exports differ for ${packageName}`,
		);
		const commands = Object.entries(manifest.bin ?? {});

		// Commands run when loaded. Check them and the schema together below.
		const entryFiles = new Set(commands.map(([, entry]) => entry));
		const schemaPath = "./packall.config.schema.json";
		const specifiers = [];
		for (const [subpath, target] of Object.entries(manifest.exports)) {
			const executable = subpath === "./bin" || subpath.startsWith("./bin/");
			assert.equal(
				entryFiles.has(target),
				executable,
				`Unexpected executable mapping for ${packageName} export ${subpath} to ${target}`,
			);
			if (executable || subpath === "./package.json" || subpath === schemaPath) continue;
			specifiers.push(join(packageName, subpath).replaceAll("\\", "/"));
		}
		writeFileSync(
			join(project, "imports.mjs"),
			specifiers.map((specifier) => `await import(${JSON.stringify(specifier)});\n`).join(""),
		);
		run("node", ["imports.mjs"], project);
		process.stdout.write(
			`every entry point of ${packageName} loads from a clean npm install\n`,
		);
		checkPackedImports(project, specifiers);

		// Loading is not enough: a layer built under another key, or from a second
		// copy of `@packall/plugin`, would load and still satisfy no plugin.
		if (packageName === "@packall/host") {
			writeFileSync(join(project, "services.mjs"), hostServices);
			run("node", ["services.mjs"], project);
			process.stdout.write(
				"both packed transports supply the Transport a packed plugin asks for\n",
			);
		}

		for (const [command, entry] of commands) {
			if (command === "packall") {
				const require = createRequire(join(project, "package.json"));
				const file = require.resolve(packageName + schemaPath.slice(1));
				const schema = run("node", [join(installed, entry), "config", "schema"], project);
				if (!readFileSync(file).equals(Buffer.from(schema))) {
					throw new Error("Packed schema differs from `packall config schema`");
				}
				process.stdout.write("packed schema matches packall config schema\n");
			}
			const output = run("node", [join(installed, entry), "--version"], project);
			if (!output.includes(manifest.version)) {
				throw new Error(
					`\`${command} --version\` printed ${JSON.stringify(output)}, expected ${manifest.version}`,
				);
			}
			// `--version` prints the same line under every name; the usage line does not.
			const help = run("node", [join(installed, entry), "--help"], project);
			if (!help.includes(`${command} [flags]`)) {
				throw new Error(
					`\`${command} --help\` does not name ${command}: ${JSON.stringify(help)}`,
				);
			}
			process.stdout.write(
				`${command} ${manifest.version} starts from a clean npm install of ${packageName}\n`,
			);
		}
	}
} finally {
	await rm(root, { recursive: true, force: true });
}
