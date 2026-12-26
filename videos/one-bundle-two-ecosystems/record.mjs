/** Records what the film's screens show. Needs Node, Bash and a build of every package. */
import { spawnSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const here = import.meta.dirname;
const packages = resolve(here, "../../packages");
const cli = join(packages, "cli/dist/bin/packall.js").replaceAll("\\", "/");

const PROJECT = [
	"cat package.json requirements.txt",
	"packall --experimental pypi --file package.json --pypi:file requirements.txt --pypi:python 3.12 --layout dir --out ./mixed",
	"find mixed -name '*.tgz' -o -name '*.whl' | sort",
];
const HOST = ["node route.mjs picocolors pypi:markdown-it-py acme:forecast-models"];

function record(commands, cwd) {
	return commands.map((command) => {
		const { status, stdout } = spawnSync(
			"bash",
			["-c", `packall() { node '${cli}' "$@"; }\nexec 2>&1\n${command}`],
			{ cwd, env: { ...process.env, FORCE_COLOR: "1" }, encoding: "utf8" },
		);
		if (status !== 0) {
			throw new Error(`${command}\n${stdout}`);
		}
		return { command, status, output: stdout.trimEnd() };
	});
}

const root = mkdtempSync(join(tmpdir(), "packall-one-bundle-"));
const scope = join(root, "host/node_modules/@packall");
const linked = ["core", "host", "npm", "plugin", "pypi"];
try {
	cpSync(join(here, "project"), join(root, "project"), { recursive: true });
	cpSync(join(here, "host"), join(root, "host"), { recursive: true });
	mkdirSync(scope, { recursive: true });
	for (const name of linked) {
		symlinkSync(join(packages, name), join(scope, name), "junction");
	}
	const project = record(PROJECT, join(root, "project"));
	const host = record(HOST, join(root, "host"));
	for (const name of linked) {
		unlinkSync(join(scope, name));
	}
	const manifest = JSON.parse(
		readFileSync(join(root, "project/mixed/bundle-manifest.json"), "utf8"),
	);
	const session = { project, host, packages: manifest.packages };
	writeFileSync(join(here, "session.json"), `${JSON.stringify(session, null, "\t")}\n`);
} finally {
	rmSync(root, { recursive: true, force: true });
}
