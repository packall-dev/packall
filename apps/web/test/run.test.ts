import * as Effect from "effect/Effect";
import { InMemoryFs } from "just-bash/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bundleCommand, bundleCommandInput } from "@packall/cli";
import { definePlugin, makeBundleCommand } from "@packall/host/cli";
import { Plugin, Setting } from "@packall/plugin";
import { decodeKeys } from "../src/features/runner/shell/keys";
import { run } from "../src/lib/browser";
import { registry, TARBALL } from "./npm-registry";

const HOME = "/home/user";

// Effect caches its default fetch reference. Forward each request to this test’s registry.
let respond: typeof globalThis.fetch;
const forward: typeof globalThis.fetch = (input, init) => respond(input, init);
beforeEach(() => {
	vi.stubGlobal("fetch", forward);
});
afterEach(() => {
	vi.unstubAllGlobals();
});

/**
 * Runs `packall tiny --layout single --yes`, and `flags`, in a filesystem of
 * `capacity` bytes.
 */
const runTiny = async (capacity: number, flags: ReadonlyArray<string> = []) => {
	respond = registry(1_000);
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

it("interrupts a download with exit 130 and releases its staging tree", async () => {
	const controller = new AbortController();
	const fileSystem = new InMemoryFs();
	await fileSystem.mkdir(HOME, { recursive: true });
	const fetch = registry(1000);
	let staging: Array<string> = [];
	respond = async (input, init) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url === TARBALL) {
			staging = await fileSystem.readdir("/tmp");
			controller.abort();
		}
		return fetch(input, init);
	};
	let stdout = "";
	const result = await run({
		command: bundleCommand,
		args: ["tiny", "--save-config", "cancelled.json"],
		fileSystem,
		cwd: HOME,
		columns: 80,
		rows: 24,
		signal: controller.signal,
		input: { acquire: () => () => {} },
		write: () => {},
		writeOut: (text) => void (stdout += text),
	});
	expect.soft(staging).toHaveLength(1);
	expect.soft(result.exitCode).toBe(130);
	expect.soft(stdout).toBe("");
	expect.soft(await fileSystem.readdir("/tmp")).toEqual([]);
	expect.soft(await fileSystem.readdir(HOME)).toEqual([]);
});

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

/**
 * Runs `packall` with `args`, which the parser refuses before anything is
 * fetched, in a terminal with the variables `env`.
 */
const runRefused = async (
	args: ReadonlyArray<string>,
	env?: Readonly<Record<string, string>>,
	command: typeof bundleCommand = bundleCommand,
) => {
	const fileSystem = new InMemoryFs();
	await fileSystem.mkdir(HOME, { recursive: true });
	let stdout = "";
	let stderr = "";
	const acquire = vi.fn<() => never>(() => {
		throw new Error("Unexpected prompt");
	});

	const result = await run({
		command,
		args,
		env,
		fileSystem,
		cwd: HOME,
		columns: 80,
		rows: 24,
		input: { acquire },
		write: (text) => void (stderr += text),
		writeOut: (text) => void (stdout += text),
	});

	return { ...result, stdout, stderr, acquire };
};

it.each([
	["--wizard"],
	["--wizard", "--token", "private-marker"],
	["--token=private-marker", "--wizard"],
	["pack", "--wizard", "--npm:token=private-marker"],
	["pack", "--npm:key", "private-marker", "--wizard"],
])("refuses %j before any wizard preview or prompt for secret settings", async (...args) => {
	const [npm, pypi] = bundleCommandInput.ecosystems;
	const secret = definePlugin({
		id: npm.id,
		descriptors: {},
		help: npm.help,
		preflightTimeoutMs: npm.preflightTimeoutMs,
		plugin: Plugin.make({
			id: "private",
			version: "1.0.0",
			description: "Test private settings",
			settings: {
				token: Setting.String.pipe(Setting.withDefault("private-default"), Setting.secret),
				key: Setting.String.pipe(Setting.path, Setting.secret),
			},
			rules: () => {
				throw new Error("Unexpected rules call");
			},
			registry: () => Effect.die("Unexpected registry call"),
		}),
	});
	const command = makeBundleCommand({ ...bundleCommandInput, ecosystems: [secret, pypi] });
	const result = await runRefused(args, undefined, command);
	expect
		.soft(result.stderr)
		.not.toMatch(/private-marker|private-default|Current command|Command ready|Command wizard/);
	expect.soft(result.stderr).toContain("Omit --wizard");
	expect.soft(result.stderr).toContain("secret settings");
	expect.soft(result.stdout).toBe("");
	expect.soft(result.acquire).not.toHaveBeenCalled();
	expect.soft(result.hasRun).toBe(false);
	expect(result.exitCode).toBe(2);
});

it("reports a broken keyboard as a failure rather than a cancellation", async () => {
	const result = await run({
		command: bundleCommand,
		args: ["--wizard"],
		fileSystem: new InMemoryFs(),
		cwd: HOME,
		columns: 100,
		rows: 24,
		input: {
			acquire: () => {
				throw new Error("Keyboard failed");
			},
		},
		write: () => {},
		writeOut: () => {},
	});
	expect.soft(result.exitCode).toBe(1);
	expect.soft(result.hasRun).toBe(false);
});

it("keeps the version on stdout even with --wizard", async () => {
	const result = await runRefused(["--wizard", "-v"]);
	expect.soft(result.exitCode).toBe(0);
	expect.soft(result.stdout).toMatch(/\d+\.\d+\.\d+/);
	expect.soft(result.stderr).toBe("");
});

it("shows help without starting a wizard or running the command", async () => {
	const result = await runRefused(["--wizard", "--help", "--json"]);
	expect.soft(result.exitCode).toBe(0);
	expect.soft(result.stdout).toContain("--wizard");
	expect.soft(result.stderr).toBe("");
	expect.soft(result.hasRun).toBe(false);
});

it.each([
	"--non-interactive",
	"--yes",
	"--y",
	"--y=true",
	"-y",
	"-y=true",
	"-qy",
	"-yc 2",
	"-y -c 2",
	"-ys ms",
	"-yc=2",
	"--dry-run",
	"--accessible",
])("refuses the redraw-only wizard under %s", async (flag) => {
	const result = await runRefused(["--wizard", ...flag.split(" ")]);
	expect.soft(result.acquire).not.toHaveBeenCalled();
	expect.soft(result.exitCode).toBe(2);
	expect.soft(result.hasRun).toBe(false);
	expect.soft(result.stderr).toContain("Omit --wizard");
	expect.soft(result.stderr).not.toContain("\u001b[2K");
});

it.each([
	{ args: ["--no-color"], env: {}, answer: "\t\r", hasRun: false },
	{ args: [], env: { NO_COLOR: "1" }, answer: "\t\t\r", hasRun: true },
])(
	"shows the active wizard answer without color for $args $env",
	async ({ args, env, answer, hasRun }) => {
		let stderr = "";
		let stdout = "";
		const result = await run({
			command: bundleCommand,
			args: ["--wizard", "--concurrency", "0", ...args],
			env,
			fileSystem: new InMemoryFs(),
			cwd: HOME,
			columns: 80,
			rows: 24,
			input: {
				acquire: (sink) => {
					const keys = stderr.includes("Command ready") ? answer : "\r";
					for (const key of decodeKeys(keys)) sink.key(key);
					return () => {};
				},
			},
			write: (text) => void (stderr += text),
			writeOut: (text) => void (stdout += text),
		});
		const frames = stderr.split("Run this command?").slice(1);
		expect.soft(frames[0]).toContain("> yes / no");
		expect.soft(frames[1]).toContain("yes / > no");
		expect.soft(frames.at(-1)).toContain(hasRun ? "> yes / no" : "yes / > no");
		expect.soft(stderr).not.toMatch(/\[[\d;]*m/u);
		expect.soft(stdout).toBe("");
		expect.soft(result.hasRun).toBe(hasRun);
		expect.soft(result.exitCode).toBe(hasRun ? 2 : 0);
	},
);

it("opens the wizard in a phone-width terminal and erases wrapped prompts", async () => {
	let stderr = "";
	const result = await run({
		command: bundleCommand,
		args: ["--wizard"],
		fileSystem: new InMemoryFs(),
		cwd: HOME,
		columns: 20,
		rows: 24,
		input: {
			acquire: (sink) => {
				for (const key of decodeKeys(stderr.includes("Set ") ? "\u0003" : "\r"))
					sink.key(key);
				return () => {};
			},
		},
		write: (text) => void (stderr += text),
		writeOut: () => {},
	});

	expect.soft(stderr).toContain("Current command");
	expect.soft(stderr).not.toContain("Omit --wizard");
	expect.soft(stderr).toContain("\u001b[1A");
	expect.soft(result.exitCode).toBe(130);
	expect.soft(result.hasRun).toBe(false);
});

it("writes only the failure document when --json excludes the wizard", async () => {
	const result = await runRefused(["--wizard", "--json"]);
	expect.soft(result.exitCode).toBe(2);
	expect.soft(result.stdout).toBe("");
	expect.soft(JSON.parse(result.stderr)).toMatchObject({
		ok: false,
		error: { code: "invalid_value", message: expect.stringContaining("Omit --wizard") },
	});
});

it.each(["0", "-1", "2147483648", "1.5", "9007199254740992", "NaN"])(
	"rejects timeout %s before fetching",
	async (value) => {
		const fetch = vi.fn<typeof globalThis.fetch>();
		respond = fetch;
		const result = await runRefused(["tiny", "--json", "--timeout", value]);
		expect.soft(result.exitCode).toBe(2);
		expect.soft(result.stdout).toBe("");
		expect.soft(JSON.parse(result.stderr).error.message).toContain("--timeout");
		expect.soft(fetch).not.toHaveBeenCalled();
	},
);

/** How many times `text` holds `part`. */
const count = (text: string, part: string) => text.split(part).length - 1;

/** Expects the help once and then one error block, all on stderr, with nothing on stdout. */
const expectUsageOnStderr = ({ stdout, stderr }: { stdout: string; stderr: string }) => {
	expect.soft(stdout).toBe("");
	expect.soft(count(stderr, "USAGE")).toBe(1);
	expect.soft(count(stderr, "ERROR")).toBe(1);
	expect.soft(stderr.indexOf("USAGE")).toBeLessThan(stderr.indexOf("ERROR"));
};

it.each([
	{ args: [], env: undefined, styled: true },
	{ args: ["--no-color"], env: undefined, styled: false },
	{ args: [], env: { NO_COLOR: "1" }, styled: false },
])(
	"exits 2 with the help and then the error on stderr for a refused flag with $args $env",
	async ({ args, env, styled }) => {
		const fetch = vi.fn<typeof globalThis.fetch>();
		respond = fetch;
		const result = await runRefused(["tiny", "--layout", "nonsense", ...args], env);

		expect.soft(result.exitCode).toBe(2);
		expect.soft(result.hasRun).toBe(false);
		expectUsageOnStderr(result);
		expect.soft(result.stderr).toContain('Invalid value for flag --layout: "nonsense"');
		expect.soft(result.stderr.includes("\u001b[")).toBe(styled);
		expect.soft(fetch).not.toHaveBeenCalled();
	},
);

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
				expectUsageOnStderr(text);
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
		const json = await runRefused(["--file", path, "--json"]);
		expect(JSON.parse(json.stderr).error.message).toContain(path);
	},
);

it.each([[[]], [["--json"]]])(
	"omits a slashless FTP query from file errors with %j",
	async (args) => {
		const { exitCode, stdout, stderr } = await runRefused([
			"--file",
			"ftp:mirror.example/config?FAKE_QUERY",
			...args,
		]);
		expect(exitCode).toBe(2);
		expect(stderr).toContain("a local file path");
		expect(stdout + stderr).not.toContain("FAKE_QUERY");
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
