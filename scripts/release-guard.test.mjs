import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, expect, it } from "vitest";

const guard = fileURLToPath(new URL("release-guard.mjs", import.meta.url));

let root = "";
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "packall-release-guard-"));
});
afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

/**
 * Runs the guard over `manifests`, with `answer` as what npm says to every query.
 *
 * The stub is the only `npm` on the guard's PATH, so no test reaches the registry.
 */
const runGuard = (manifests, answer = {}) => {
	for (const [index, manifest] of manifests.entries()) {
		const directory = join(root, "packages", String(index));
		mkdirSync(directory, { recursive: true });
		writeFileSync(join(directory, "package.json"), JSON.stringify(manifest));
	}

	const bin = join(root, "bin");
	const log = join(root, "npm-calls.txt");
	const stub = join(root, "npm.mjs");
	mkdirSync(bin);
	writeFileSync(log, "");
	writeFileSync(
		stub,
		`import { appendFileSync } from "node:fs";
const { stdout = "", stderr = "", status = 0 } = ${JSON.stringify(answer)};
appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(" ") + "\\n");
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exitCode = status;
`,
	);
	writeFileSync(join(bin, "npm.cmd"), '@"%GUARD_NODE%" "%GUARD_STUB%" %*\r\n');
	writeFileSync(join(bin, "npm"), '#!/bin/sh\nexec "$GUARD_NODE" "$GUARD_STUB" "$@"\n');
	chmodSync(join(bin, "npm"), 0o755);

	const { status, stderr } = spawnSync(process.execPath, [guard], {
		cwd: root,
		encoding: "utf8",
		env: {
			PATH: bin,
			ComSpec: process.env.ComSpec,
			SystemRoot: process.env.SystemRoot,
			// Kept out of the scripts, where a shell would expand `$` or `%` in a path.
			GUARD_NODE: process.execPath,
			GUARD_STUB: stub,
		},
	});
	const calls = readFileSync(log, "utf8").split("\n").filter(Boolean);
	return { status, stderr, calls };
};

const hidden = { name: "@test/hidden", version: "1.0.0", private: true };
const shown = {
	name: "@test/shown",
	version: "2.0.0",
	dependencies: { "@test/hidden": "workspace:*" },
};
const line = "@test/shown@2.0.0 depends on private @test/hidden";

it("passes without asking npm when no public package needs a private one", () => {
	const result = runGuard([
		hidden,
		{ ...shown, dependencies: {}, devDependencies: shown.dependencies },
		{ ...shown, name: "@test/also-hidden", private: true },
	]);
	expect(result).toEqual({ status: 0, stderr: "", calls: [] });
});

it("passes a version npm already has", () => {
	const result = runGuard([hidden, shown], { stdout: "2.0.0\n" });
	expect(result).toEqual({ status: 0, stderr: "", calls: ["view @test/shown@2.0.0 version"] });
});

it.each([
	["a known package without the version", {}],
	[
		"a package npm does not know",
		{ status: 1, stderr: "npm error code E404\nnpm error 404 Not Found\n" },
	],
])("stops the release as unpublished for %s", (_, answer) => {
	const { status, stderr } = runGuard([hidden, shown], answer);
	expect.soft(status).toBe(1);
	expect.soft(stderr).toContain("would publish against versions npm does not have");
	expect.soft(stderr).toContain(`  ${line}\n`);
	expect.soft(stderr).not.toContain("could not confirm");
});

it("stops the release for a private peer dependency", () => {
	const { dependencies: peerDependencies, ...rest } = shown;
	const { status, stderr } = runGuard([hidden, { ...rest, peerDependencies }]);
	expect.soft(status).toBe(1);
	expect.soft(stderr).toContain(line);
});

// Whether the version exists is unknown here, so the release stops, but not as unpublished.
it.each([
	[
		"npm's first error line",
		{
			status: 1,
			stderr: "npm warn slow\nnpm error code ETIMEDOUT\nnpm error network timed out\n",
		},
		"npm error code ETIMEDOUT",
	],
	["the exit code when npm says nothing", { status: 7 }, "npm view exited with 7"],
])("stops the release as unconfirmed, giving %s", (_, answer, reason) => {
	const { status, stderr } = runGuard([hidden, shown], answer);
	expect.soft(status).toBe(1);
	expect.soft(stderr).toContain("could not confirm with npm");
	expect.soft(stderr).toContain(`  ${line}: ${reason}\n`);
	expect.soft(stderr).not.toContain("npm does not have");
});
