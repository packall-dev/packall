import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const forbidden = [
	["registry-npm", "npm/node"],
	["registry-npm", "registry-npm/node"],
	["registry-npm/node", "npm"],
	["registry-npm/node", "host/cli"],
	["core", "core/node"],
	["cli", "host/node"],
	["host", "host/node"],
	["host/browser", "host/node"],
	["host/cli", "core/node"],
	["plugin", "host"],
	["npm-native", "npm-native/node"],
	["npm-native", "npm/node"],
	["npm-native", "npm/command"],
	["npm-native", "host"],
	["npm-native", "host/cli"],
	["npm-native", "host/node"],
	["npm-native/node", "npm/command"],
	["npm-native/node", "host/cli"],
	["npm-native/node", "host/node"],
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
	["npm-native", "npm/plugin"],
	["npm-native/node", "npm-native"],
];

// Fallow reports paths with forward slashes on both Windows and Linux.
function source(entry) {
	const [name, subpath = ""] = entry.split("/");
	return posix.join("packages", name, "src", subpath, "index.ts");
}

const fallow = fileURLToPath(import.meta.resolve("fallow/bin/fallow"));
function analyze(cwd, expectedStatus, ...args) {
	const result = spawnSync(process.execPath, [fallow, "dead-code", "--format", "json", ...args], {
		cwd,
		encoding: "utf8",
	});
	assert.equal(result.status, expectedStatus, result.stderr);
	return JSON.parse(result.stdout);
}

const root = mkdtempSync(join(tmpdir(), "packall-boundaries-"));
try {
	// Keep the real export maps but omit installed workspace links. Fallow on Windows
	// can miss cross-package imports through those links in a pnpm checkout.
	copyFileSync(".fallowrc.json", join(root, ".fallowrc.json"));
	writeFileSync(join(root, "package.json"), JSON.stringify({ workspaces: ["packages/*"] }));
	const edges = [...allowed, ...forbidden];
	for (const entry of new Set(edges.flat())) {
		const [name] = entry.split("/");
		const workspace = join("packages", name);
		const file = join(root, source(entry));
		mkdirSync(dirname(file), { recursive: true });
		copyFileSync(join(workspace, "package.json"), join(root, workspace, "package.json"));
		const imports = edges.flatMap(([from, to]) =>
			from === entry ? `import "@packall/${to}";` : [],
		);
		writeFileSync(file, [...imports, "export {};"].join("\n"));
	}

	const { boundary_violations: violations } = analyze(root, 1);
	const actual = violations.map(({ from_zone, to_zone }) => `${from_zone} -> ${to_zone}`);
	const expected = forbidden.map(([from, to]) => `${from} -> ${to}`.replaceAll("/", "-"));
	assert.deepEqual(actual.toSorted(), expected.toSorted());
	// An unresolved import also produces no boundary violation.
	for (const [from, to] of allowed) {
		const trace = analyze(root, 0, "--trace-file", source(from));
		assert.ok(
			trace.imports_from.includes(source(to)),
			`Fallow did not resolve ${from} -> ${to}`,
		);
	}
	console.log(
		`Fallow rejected ${expected.length} forbidden imports and resolved all ${allowed.length} allowed imports`,
	);
} finally {
	rmSync(root, { recursive: true, force: true });
}
