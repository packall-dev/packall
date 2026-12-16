import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const forbidden = [
	["registry-npm", "npm/node"],
	["registry-npm", "registry-npm/node"],
	["registry-npm/node", "host/cli"],
	["core", "core/node"],
	["cli", "host/node"],
	["host", "host/node"],
	["host/browser", "host/node"],
	["host/cli", "core/node"],
	["plugin", "host"],
];
for (const name of ["npm", "pypi"]) {
	for (const backend of [name, `${name}/node`]) {
		for (const dependency of [
			"host/cli",
			"host/node",
			"plugin",
			`${name}/command`,
			`${name}/plugin`,
		]) {
			forbidden.push([backend, dependency]);
		}
	}
	forbidden.push(
		[name, `${name}/node`],
		[`${name}/plugin`, "host/cli"],
		[`${name}/plugin`, `${name}/command`],
		[`${name}/plugin`, `${name}/node`],
		[`${name}/command`, "host/node"],
	);
}

const allowed = [
	["registry-npm", "npm"],
	["registry-npm/node", "npm/node"],
	["npm/plugin", "plugin"],
	["pypi/command", "host/cli"],
];

const root = mkdtempSync(join(tmpdir(), "packall-boundaries-"));
try {
	// Keep the real export maps but omit installed workspace links. Fallow on Windows
	// can miss cross-package imports through those links in a pnpm checkout.
	copyFileSync(".fallowrc.json", join(root, ".fallowrc.json"));
	writeFileSync(join(root, "package.json"), JSON.stringify({ workspaces: ["packages/*"] }));
	const edges = [...allowed, ...forbidden];
	for (const entry of new Set(edges.flat())) {
		const [name, subpath = ""] = entry.split("/");
		const workspace = join("packages", name);
		const directory = join(root, workspace, "src", subpath);
		mkdirSync(directory, { recursive: true });
		copyFileSync(join(workspace, "package.json"), join(root, workspace, "package.json"));
		const imports = edges.flatMap(([from, to]) =>
			from === entry ? `import "@packall/${to}";` : [],
		);
		writeFileSync(join(directory, "index.ts"), [...imports, "export {};"].join("\n"));
	}

	const fallow = fileURLToPath(import.meta.resolve("fallow/bin/fallow"));
	const result = spawnSync(process.execPath, [fallow, "dead-code", "--format", "json"], {
		cwd: root,
		encoding: "utf8",
	});
	assert.equal(result.status, 1, result.stderr);
	const { boundary_violations: violations } = JSON.parse(result.stdout);
	const actual = violations.map(({ from_zone, to_zone }) => `${from_zone} -> ${to_zone}`);
	const expected = forbidden.map(([from, to]) => `${from} -> ${to}`.replaceAll("/", "-"));
	assert.deepEqual(actual.toSorted(), expected.toSorted());
	console.log(
		`Fallow rejected all ${expected.length} forbidden imports and accepted the controls`,
	);
} finally {
	rmSync(root, { recursive: true, force: true });
}
