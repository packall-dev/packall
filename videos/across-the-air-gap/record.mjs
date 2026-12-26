/**
 * Records the terminal sessions the film shows. Needs Linux with unprivileged user namespaces,
 * Node, npm, Python 3.12 and pip, and a built `packages/cli`.
 *
 * The isolated machine is simulated. Its commands run in one network namespace whose only
 * interface is a loopback that is down, with a home directory that starts empty.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const here = import.meta.dirname;
const cli = resolve(here, "../../packages/cli/dist/bin/packall.js");

const ONLINE = [
	"packall --experimental pypi picocolors@1.1.1 pypi:markdown-it-py==3.0.0 --pypi:python 3.12 --layout dir --out ./mixed",
	"find mixed -name '*.tgz' -o -name '*.whl' | sort",
];
const ISOLATED = [
	"curl -sS https://registry.npmjs.org",
	"npm cache ls",
	"pip cache list",
	"npm install --offline ./mixed/npm/picocolors/-/picocolors-1.1.1.tgz",
	"python3 -m venv --without-pip .venv",
	'PIP_CONFIG_FILE=/dev/null pip --python .venv/bin/python install --isolated --index-url "file://$PWD/mixed/pypi/simple/" markdown-it-py==3.0.0',
	"node build.mjs",
	"cat notes.html",
];

/** Runs every command, even after a failure: the film shows one that has to fail. */
function record(commands, cwd, home) {
	const env = { ...process.env, HOME: home, FORCE_COLOR: "1", npm_config_color: "false" };
	return commands.map((command) => {
		const started = Date.now();
		const { status, stdout } = spawnSync(
			"bash",
			["-c", `packall() { node '${cli}' "$@"; }\nexec 2>&1\n${command}`],
			{ cwd, env, encoding: "utf8" },
		);
		return { command, status, milliseconds: Date.now() - started, output: stdout.trimEnd() };
	});
}

const [mode, machine] = process.argv.slice(2);
if (mode === "isolated") {
	const steps = record(ISOLATED, join(machine, "project"), join(machine, "home"));
	process.stdout.write(JSON.stringify(steps));
} else {
	const root = mkdtempSync(join(tmpdir(), "packall-air-gap-"));
	try {
		const online = join(root, "online");
		const isolated = join(root, "isolated");
		mkdirSync(online);
		mkdirSync(join(isolated, "home"), { recursive: true });
		cpSync(join(here, "project"), join(isolated, "project"), { recursive: true });
		const packed = record(ONLINE, online, process.env.HOME);
		cpSync(join(online, "mixed"), join(isolated, "project", "mixed"), { recursive: true });
		const { stdout, stderr, status } = spawnSync(
			"unshare",
			[
				"--map-root-user",
				"--net",
				process.execPath,
				import.meta.filename,
				"isolated",
				isolated,
			],
			{ encoding: "utf8" },
		);
		if (status !== 0) {
			throw new Error(stderr);
		}
		const session = { online: packed, isolated: JSON.parse(stdout) };
		const plain = JSON.stringify(session, null, "\t").replaceAll(root, "");
		writeFileSync(join(here, "session.json"), `${plain}\n`);
		const manifest = JSON.parse(
			readFileSync(join(online, "mixed", "bundle-manifest.json"), "utf8"),
		);
		process.stdout.write(`${manifest.packages.length} packages crossed\n`);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}
