// Installs each package that ships a command into an empty directory of its
// own with npm, beside only the packages it depends on, and starts every
// command in its `bin`. So the dependency ranges a consumer resolves are what
// gets tested, and so is each command installed without the others. The
// workspace runs against `pnpm-lock.yaml`, which pins versions a fresh install
// does not get.
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Each package that ships a command, last, after the workspace packages it needs.
const installs = [
	["core", "cli-core", "npm"],
	["core", "cli-core", "npm", "cli"],
];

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

const root = await mkdtemp(join(tmpdir(), "packall-install-smoke-"));
try {
	// `pnpm pack` rewrites `workspace:*` and applies `publishConfig`, as publishing does.
	const tarballs = new Map();
	for (const name of new Set(installs.flat())) {
		const destination = join(root, "tarballs", name);
		run("pnpm", ["pack", "--pack-destination", destination], join("packages", name));
		const [tarball] = readdirSync(destination);
		tarballs.set(name, join(destination, tarball));
	}

	for (const names of installs) {
		const name = names.at(-1);
		const project = join(root, "projects", name);
		mkdirSync(project, { recursive: true });
		writeFileSync(join(project, "package.json"), JSON.stringify({ private: true }));
		const files = names.map((each) => tarballs.get(each));
		// With `--engine-strict` a dependency whose `engines` rejects this Node fails
		// the install, where npm would otherwise warn and carry on.
		run("npm", ["install", "--engine-strict", "--no-audit", "--no-fund", ...files], project);

		const { name: packageName } = JSON.parse(
			readFileSync(join("packages", name, "package.json"), "utf8"),
		);
		const installed = join(project, "node_modules", ...packageName.split("/"));
		const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
		for (const [command, entry] of Object.entries(manifest.bin)) {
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
