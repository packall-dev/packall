import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const gitTagLines = (report) =>
	report
		.trim()
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line))
		.filter((event) => event.type === "git-tag")
		.map((event) => `New tag: ${event.tag}`);

if (process.argv.includes("--check")) {
	assert.deepEqual(
		gitTagLines(
			'{"type":"npm-publish","packageName":"@packall/core"}\n' +
				'{"type":"git-tag","tag":"@packall/core@1.2.3"}\n',
		),
		["New tag: @packall/core@1.2.3"],
	);
	process.exit(0);
}

const temporaryDirectory = await mkdtemp(join(tmpdir(), "packall-release-"));
const reportPath = join(temporaryDirectory, "publish-report.jsonl");
let exitCode = 1;

try {
	const result = spawnSync("pnpm run release", {
		encoding: "utf8",
		env: { ...process.env, CHANGESETS_OUTPUT: reportPath },
		shell: true,
	});

	if (result.stdout) process.stdout.write(result.stdout);
	if (result.stderr) process.stderr.write(result.stderr);
	if (result.error) throw result.error;

	exitCode = result.status ?? 1;
	if (exitCode === 0) {
		for (const line of gitTagLines(await readFile(reportPath, "utf8"))) console.log(line);
	}
} finally {
	await rm(temporaryDirectory, { force: true, recursive: true });
}

if (exitCode !== 0) process.exit(exitCode);
