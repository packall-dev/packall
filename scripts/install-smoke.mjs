// Installs the packed packages into an empty directory with npm and starts
// every command in `bin`, so the dependency ranges a consumer resolves are
// what gets tested. The workspace runs against `pnpm-lock.yaml`, which pins
// versions a fresh install does not get.
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const packages = ["core", "registry-npm", "cli"];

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
	const tarballs = join(root, "tarballs");
	const project = join(root, "project");
	await mkdir(project);

	// `pnpm pack` rewrites `workspace:*` and applies `publishConfig`, as publishing does.
	for (const name of packages) {
		run("pnpm", ["pack", "--pack-destination", tarballs], join("packages", name));
	}

	await writeFile(join(project, "package.json"), JSON.stringify({ private: true }));
	const files = (await readdir(tarballs)).map((file) => join(tarballs, file));
	// With `--engine-strict` a dependency whose `engines` rejects this Node fails
	// the install, where npm would otherwise warn and carry on.
	run("npm", ["install", "--engine-strict", "--no-audit", "--no-fund", ...files], project);

	const cliRoot = join(project, "node_modules", "@packall", "cli");
	const manifest = JSON.parse(await readFile(join(cliRoot, "package.json"), "utf8"));
	for (const [name, entry] of Object.entries(manifest.bin)) {
		const output = run("node", [join(cliRoot, entry), "--version"], project);
		if (!output.includes(manifest.version)) {
			throw new Error(
				`\`${name} --version\` printed ${JSON.stringify(output)}, expected ${manifest.version}`,
			);
		}
		// `--version` prints the same line under every name; the usage line does not.
		const help = run("node", [join(cliRoot, entry), "--help"], project);
		if (!help.includes(`${name} [flags]`)) {
			throw new Error(`\`${name} --help\` does not name ${name}: ${JSON.stringify(help)}`);
		}
		process.stdout.write(`${name} ${manifest.version} starts from a clean npm install\n`);
	}
} finally {
	await rm(root, { recursive: true, force: true });
}
