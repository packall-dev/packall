import { InMemoryFs } from "just-bash/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bundleCommand } from "@packall/cli";
import { run } from "../src/lib/browser";

const HOME = "/home/user";
const TARBALL = "https://registry.npmjs.org/tiny/-/tiny-1.0.0.tgz";

/** A registry holding one package, `tiny@1.0.0`, whose tarball is `size` bytes. */
const registry = (size: number): typeof globalThis.fetch => {
	const packument = {
		name: "tiny",
		"dist-tags": { latest: "1.0.0" },
		versions: { "1.0.0": { name: "tiny", version: "1.0.0", dist: { tarball: TARBALL } } },
	};

	return (input) => {
		const url = input instanceof Request ? input.url : String(input);
		return Promise.resolve(
			url === TARBALL
				? new Response(new Uint8Array(size))
				: new Response(JSON.stringify(packument), {
						headers: { "content-type": "application/json" },
					}),
		);
	};
};

afterEach(() => {
	vi.unstubAllGlobals();
});

/**
 * Runs `packall tiny --layout single --yes`, and `flags`, in a filesystem of
 * `capacity` bytes.
 */
const runTiny = async (capacity: number, flags: ReadonlyArray<string> = []) => {
	vi.stubGlobal("fetch", registry(1_000));
	const fileSystem = new InMemoryFs(undefined, { maxTotalBytes: capacity });
	await fileSystem.mkdir(HOME, { recursive: true });
	let printed = "";
	let stdout = "";

	const result = await run({
		command: bundleCommand,
		args: ["tiny", "--layout", "single", "--yes", ...flags],
		fileSystem,
		cwd: HOME,
		columns: 80,
		rows: 24,
		input: { acquire: () => () => {} },
		write: (text) => void (printed += text),
		writeOut: (text) => void (stdout += text),
	});

	return { exitCode: result.exitCode, printed, stdout };
};

it("says what to do after a run that filled the tab's filesystem", async () => {
	const { exitCode, printed } = await runTiny(1_500);

	expect.soft(exitCode).toBe(1);
	expect.soft(printed).toContain("Out of room in this tab");
	expect.soft(printed).toContain("npx @packall/cli tiny --layout single --yes");
});

const unusedRegistry = [
	"--registry",
	"pypi:https:/user:FAKE_TOKEN@mirror.example/simple/?token=FAKE_QUERY#FAKE_FRAGMENT",
];

it("keeps registry secrets out of the capacity warning and local command", async () => {
	const { exitCode, printed, stdout } = await runTiny(1_500, unusedRegistry);

	expect.soft(exitCode).toBe(1);
	expect.soft(stdout).toBe("");
	expect.soft(printed).toContain("Out of room in this tab");
	expect.soft(printed).not.toContain("FAKE_");
});

it("writes a full filesystem under --json as the failure document alone", async () => {
	const { exitCode, printed, stdout } = await runTiny(1_500, ["--json", ...unusedRegistry]);

	expect.soft(exitCode).toBe(1);
	expect.soft(stdout).toBe("");
	expect.soft(printed).not.toContain("Out of room in this tab");
	expect.soft(printed).not.toContain("FAKE_");
	expect.soft(JSON.parse(printed)).toMatchObject({ ok: false });
});

it("says nothing of the kind after a run that fits", async () => {
	const { exitCode, printed } = await runTiny(1_000_000);

	expect.soft(exitCode).toBe(0);
	expect.soft(printed).not.toContain("Out of room in this tab");
});

/** Runs `packall` with `args`, which the parser refuses before anything is fetched. */
const runRefused = async (args: ReadonlyArray<string>) => {
	const fileSystem = new InMemoryFs();
	await fileSystem.mkdir(HOME, { recursive: true });
	let stdout = "";
	let stderr = "";

	const result = await run({
		command: bundleCommand,
		args,
		fileSystem,
		cwd: HOME,
		columns: 80,
		rows: 24,
		input: { acquire: () => () => {} },
		write: (text) => void (stderr += text),
		writeOut: (text) => void (stdout += text),
	});

	return { ...result, stdout, stderr };
};

it("exits 2 for a flag the parser refuses, as the installed command does", async () => {
	const { exitCode, hasRun, stdout, stderr } = await runRefused(["tiny", "--layout", "nonsense"]);

	expect.soft(exitCode).toBe(2);
	expect.soft(hasRun).toBe(false);
	expect.soft(stdout).toContain("USAGE");
	expect.soft(stderr).toContain('Invalid value for flag --layout: "nonsense"');
});

describe.each(["--file", "-f", "--spec-file", "--specs-file", "--npmrc"])(
	"URLs rejected by %s",
	(flag) => {
		it.each(["https://", "http://", "ftp://", "ftp:"])(
			"omits both copies of a %s URL in JSON and text",
			async (scheme) => {
				const url = `${scheme}FAKE_USER:two FAKE_TOKEN@mirror.example/config?token=FAKE_QUERY#FAKE_FRAGMENT`;
				const { exitCode, stdout, stderr } = await runRefused(["--json", flag, url]);

				expect.soft(exitCode).toBe(2);
				expect.soft(stdout).toBe("");
				expect
					.soft(JSON.parse(stderr))
					.toMatchObject({ ok: false, error: { code: "invalid_value" } });
				expect.soft(stderr).not.toContain("FAKE_");

				const text = await runRefused([flag, url]);
				expect.soft(text.exitCode).toBe(2);
				expect.soft(text.stdout).toContain("USAGE");
				expect.soft(text.stderr).toContain("a local file path");
				expect.soft(text.stdout + text.stderr).not.toContain("FAKE_");
			},
		);
	},
);

it.each(["ftp:notes.txt", "config/ftp:notes@home.txt", "C:\\config\\user@home.txt"])(
	"keeps the missing local file name %s in the diagnostic",
	async (path) => {
		const { stderr } = await runRefused(["--file", path]);
		expect(stderr).toContain(path);
	},
);

it("writes a refused flag under --json as one failure document on stderr", async () => {
	const { exitCode, stdout, stderr } = await runRefused([
		"tiny",
		"--layout",
		"nonsense",
		"--json",
	]);

	expect.soft(exitCode).toBe(2);
	expect.soft(stdout).toBe("");
	expect.soft(JSON.parse(stderr)).toMatchObject({
		ok: false,
		error: { code: "invalid_value", context: { flag: "layout" } },
	});
});
