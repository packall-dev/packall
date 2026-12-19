import { Bash } from "just-bash/browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bundleCommandInput } from "@packall/cli";
import type { CommandState } from "../src/features/runner/command";
import { toDisplay } from "../src/features/runner/command";
import { readAttachment } from "../src/features/runner/file-picks";
import { fromSearch, toSearch, toSearchString, validateSearch } from "../src/features/runner/share";
import { createArtifactStore } from "../src/features/runner/shell/artifacts";
import type { CommandOptions } from "../src/features/runner/shell/commands";
import { shellCommands } from "../src/features/runner/shell/commands";
import { decodeKeys } from "../src/features/runner/shell/keys";
import { createSession } from "../src/features/runner/shell/session";
import { parseSearch } from "../src/lib/router/search";
import { registry as npmRegistry } from "./npm-registry";

vi.mock("@packall/cli/package.json", () => ({ default: { version: "1.2.3" } }));
vi.mock("@packall/npm/package.json", async (original) => ({
	default: { ...(await original<{ default: object }>()).default, version: "2.3.4" },
}));
vi.mock("@packall/pypi/package.json", async (original) => ({
	default: { ...(await original<{ default: object }>()).default, version: "3.4.5" },
}));

const HOME = "/home/user";

const restore = (state: CommandState) =>
	fromSearch(validateSearch(parseSearch(toSearchString(state))));

/** A shell with the runner's commands, returning everything a line printed. */
const shell = (
	onArtifacts: CommandOptions["onArtifacts"] = () => {},
	answer?: string,
	columns = 80,
) => {
	let written = "";

	const bash = new Bash({ cwd: HOME, env: { HOME, PWD: HOME } });
	for (const command of shellCommands({
		write: (text) => void (written += text),
		columns: () => columns,
		rows: () => 24,
		input: {
			acquire: (sink) => {
				if (answer === undefined) throw new Error("Unexpected prompt");
				for (const key of decodeKeys(answer)) sink.key(key);
				return () => {};
			},
		},
		onArtifacts,
		onDownload: () => {},
		signal: () => undefined,
	})) {
		bash.registerCommand(command);
	}

	return async (line: string) => {
		written = "";
		const result = await bash.exec(line, { cwd: HOME, env: { PWD: HOME } });
		return {
			exitCode: result.exitCode,
			printed: written + result.stdout,
			stdout: result.stdout,
			stderr: written,
		};
	};
};

const WHEEL = "https://files.example/demo-1.0-py3-none-any.whl";

const sha256 = async (text: string): Promise<string> => {
	const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(
		"",
	);
};

/**
 * pypi.org's Simple API, holding `demo` 1.0 as one wheel with a `.metadata`
 * file and no dependencies. Every request is logged as the page sent it.
 */
const simpleIndex = async (
	requests: Array<string>,
	overrides: {
		version?: string;
		hashes?: Record<string, string>;
		metadata?: Record<string, string>;
	} = {},
): Promise<typeof globalThis.fetch> => {
	const wheel = "not a real wheel";
	const metadata = "Metadata-Version: 2.1\nName: demo\nVersion: 1.0\n";
	const page = {
		meta: { "api-version": overrides.version ?? "1.1" },
		name: "demo",
		versions: ["1.0"],
		files: [
			{
				filename: "demo-1.0-py3-none-any.whl",
				url: WHEEL,
				hashes: overrides.hashes ?? { sha256: await sha256(wheel) },
				"core-metadata": overrides.metadata ?? { sha256: await sha256(metadata) },
				size: wheel.length,
			},
		],
	};
	const answers: Readonly<Record<string, () => Response>> = {
		"https://pypi.org/simple/demo/": () =>
			new Response(JSON.stringify(page), {
				headers: { "content-type": "application/vnd.pypi.simple.v1+json" },
			}),
		[`${WHEEL}.metadata`]: () => new Response(metadata),
		[WHEEL]: () => new Response(wheel),
	};

	return (input, init) => {
		const url = input instanceof Request ? input.url : String(input);
		requests.push(`${init?.method ?? "GET"} ${url}`);

		return Promise.resolve(answers[url]?.() ?? new Response(null, { status: 404 }));
	};
};

async function sessionOutput(
	queue: (session: ReturnType<typeof createSession>) => void,
	artifacts = createArtifactStore(),
) {
	let output = "";
	const session = createSession({
		write: (text) => {
			output += text;
		},
		columns: () => 80,
		rows: () => 24,
		artifacts,
		onDownload: () => {},
	});
	try {
		session.boot();
		queue(session);
		session.submit("echo finished");
		await vi.waitFor(() => expect(output).toContain("\r\nfinished\r\n"));
		return output;
	} finally {
		session.dispose();
	}
}

describe("the CLI's commands in the terminal", () => {
	const requests: Array<string> = [];
	it.each([
		["conflicting sibling", `mkdir app && cd app && echo '{"retries":1}' > team.json`, "1"],
		["missing sibling", "mkdir app && cd app", undefined],
		["default directory", "pwd", "7"],
	] as const)("reads the attached config in the form with a %s", async (_, setup, relative) => {
		const file = await readAttachment({ name: "team.json", text: async () => '{"retries":7}' });
		const state = fromSearch({ config: file.path, "print-config": "" });
		const output = await sessionOutput((session) => {
			session.submit(setup);
			session.submit("echo untouched > keep.txt");
			session.attach(file);
			session.submit(toDisplay(fromSearch(toSearch(state))));
			session.submit("packall --config team.json --print-config");
			session.submit("cat keep.txt");
		});
		expect(output.match(/"retries": \d+/g)).toEqual(
			relative ? ['"retries": 7', '"retries": ' + relative] : ['"retries": 7'],
		);
		expect(output).toContain('"path": "/home/user/team.json"');
		expect(output.includes("Config file not found: /home/user/app/team.json")).toBe(
			relative === undefined,
		);
		expect(output).toContain("\r\nuntouched\r\n");
	});

	it("loads an attachment before the first queued run and preserves edits when another file arrives", async () => {
		const output = await sessionOutput((session) => {
			const file = { path: HOME + "/team.json", content: '{"retries":6}' };
			session.attach(file);
			session.submit("packall config print --config team.json");
			session.submit("echo changed > team.json");
			session.attach(file);
			session.attach({ path: HOME + "/other.json", content: "{}" });
			session.submit("cat team.json other.json");
		});
		expect(output).toMatch(/"retries":\s*6[\s\S]*changed\r?\n\{\}/);
	});
	// Effect retains the first fetch function it sees, so swap its implementation.
	const fetchIndex = vi.fn<typeof globalThis.fetch>();
	beforeEach(async () => {
		requests.length = 0;
		fetchIndex.mockImplementation(await simpleIndex(requests));
		vi.stubGlobal("fetch", fetchIndex);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it.each([
		["packall", "1.2.3", "tiny"],
		["npmb", "2.3.4", "tiny"],
		["pypib", "3.4.5", "demo==1.0"],
	])("records the same producer as %s --version", async (name, version, spec) => {
		const run = shell();
		expect((await run(`${name} --version`)).stdout.trim()).toBe(`${name} v${version}`);
		expect(requests).toEqual([]);
		if (name !== "pypib") fetchIndex.mockImplementation(npmRegistry(1000));
		const result = await run(`${name} ${spec} --layout flat --yes`);
		expect(result.exitCode).toBe(0);
		expect(JSON.parse((await run("cat bundle-manifest.json")).stdout).tool).toEqual({
			name,
			version,
		});
		expect((await run("cat IMPORT.md")).stdout).toContain(` by ${name} ${version}.`);
	});

	it.each(["packall", "npmb", "pypib"])("runs %s under its own name", async (name) => {
		const { printed, exitCode } = await shell()(`${name} --help`);

		expect.soft(exitCode).toBe(0);
		expect.soft(printed).toContain(`${name} [flags]`);
	});

	it.each(["CI=1 ", "TERM=dumb ", "echo input | "])(
		"refuses %spackall --wizard before asking",
		async (prefix) => {
			const result = await shell()(`${prefix}packall --wizard`);
			expect.soft(result.exitCode).toBe(2);
			expect.soft(result.stderr).toContain("Omit --wizard");
			expect.soft(requests).toHaveLength(0);
		},
	);

	it.each(["packall", "npmb", "pypib"])(
		"shows only %s's registered flags and accepts its aliases",
		async (name) => {
			const run = shell();
			const { stdout } = await run(name + " --help");
			expect(stdout.includes("--pypi:python")).toBe(name !== "npmb");
			expect(stdout.includes("--npm:optional")).toBe(name !== "pypib");
			expect(stdout.includes("--experimental-policy")).toBe(name === "packall");
			expect(stdout).toContain("--save-config");
			const flag = name === "pypib" ? "--python 3.12" : "--no-optional";
			const result = await run(name + " " + flag + " --print-config");
			expect(result.exitCode).toBe(0);
			expect(requests).toEqual([]);
		},
	);

	it.each([
		["packall -e pypi --optional", "input_invalid"],
		["packall --python 3.12", "input_invalid"],
		["packall --optional --npm:optional", "input_invalid"],
		["npmb --pypi:python 3.12", "unknown_flag"],
		["pypib --experimental pypi", "unknown_flag"],
		["packall --experimental unknown --experimental-strict demo", "invalid_value"],
		["packall --config missing.json --no-config", "invalid_value"],
		["packall --config missing.json", "invalid_value"],
		[
			"packall --experimental-policy deny -e pypi demo==1.0 --dry-run",
			"experimental_not_enabled",
		],
	])("reports usage on stderr without registry work for %s", async (line, code) => {
		const result = await shell()(line + " --json");
		expect(result.exitCode).toBe(2);
		expect(result.stdout).toBe("");
		expect(JSON.parse(result.stderr)).toMatchObject({ ok: false, error: { code } });
		expect(requests).toEqual([]);
	});

	it.each([
		["pypib requests==2.32.3 --python 3.0-3.50 --dry-run", "--python"],
		[
			"packall --experimental pypi pypi:requests==2.32.3 --pypi:python 3.0-3.50 --dry-run",
			"--pypi:python",
		],
	])(
		"rejects --python ranges beyond 50 series in the browser shell without requests: %s",
		async (line, flag) => {
			const result = await shell()(line);
			expect.soft(result.exitCode).toBe(2);
			expect.soft(result.stderr).toContain(`Unrecognised ${flag} value(s): 3.0-3.50`);
			expect.soft(result.stderr).toContain("up to 50 series");
			expect.soft(requests).toEqual([]);
		},
	);

	it("runs integer flags from a shared link with the same settings as the CLI", async () => {
		const run = shell();
		const direct = await run(
			"packall --print-config --timeout 1e3 --concurrency 1.0 --retries 0",
		);
		const state = fromSearch(
			validateSearch(parseSearch("?print-config&timeout=1e3&concurrency=1.0&retries=0")),
		);
		const linked = await run(toDisplay(restore(state)));
		expect.soft(direct.exitCode).toBe(0);
		expect.soft(linked.exitCode).toBe(0);
		expect
			.soft(JSON.parse(linked.stdout).harness)
			.toMatchObject({ requestTimeoutMs: 1000, retries: 0 });
		expect.soft(JSON.parse(linked.stdout)).toEqual(JSON.parse(direct.stdout));
		expect(requests).toEqual([]);
	});

	it("resolves virtual user, project, explicit and CLI settings without a bundle", async () => {
		const run = shell();
		await run(
			`mkdir -p .config/packall repo/.git repo/app; echo '{"prod":true,"retries":4}' > .config/packall/packall.config.json; echo '{"retries":2}' > repo/packall.config.json; echo '{"retries":6}' > repo/app/team.json`,
		);
		const project = await run("cd repo/app && packall config print");
		expect(JSON.parse(project.stdout)).toMatchObject({
			harness: { prod: true, retries: 2 },
			layers: [{ kind: "user" }, { kind: "project" }],
		});
		const state = fromSearch({
			config: "team.json",
			"no-prod": "",
			retries: "0",
			"print-config": "",
		});
		const explicit = await run("cd repo/app && " + toDisplay(state));
		expect(JSON.parse(explicit.stdout)).toMatchObject({
			harness: { prod: false, retries: 0 },
			layers: [{ kind: "explicit" }],
		});
		expect(JSON.parse((await run("packall config print --no-config")).stdout).layers).toEqual(
			[],
		);
		expect(requests).toEqual([]);
	});

	it.each([undefined, false])("prints and saves prod=%s without a manifest", async (prod) => {
		const run = shell();
		await run(`echo '{"prod":true}' > team.json`);
		const print = fromSearch({ config: "team.json", "print-config": "" });
		const save = fromSearch({
			spec: "pypi:demo==1.0",
			config: "team.json",
			"save-config": "saved.json",
			experimental: "pypi",
			yes: "",
		});
		const compose = (state: typeof print) =>
			toDisplay(fromSearch(toSearch({ ...state, values: { ...state.values, prod } })));
		expect(JSON.parse((await run(compose(print))).stdout).harness.prod).toBe(prod ?? true);
		expect((await run(compose(save))).exitCode).toBe(0);
		expect(JSON.parse((await run("cat saved.json")).stdout).prod).toBe(prod ?? true);
	});

	it.each(["npm", "pypi"])(
		"runs the remaining manifest after removing the %s reader",
		async (owner) => {
			const run = shell();
			await run(
				`echo '{"dependencies":{"tiny":"1.0.0"}}' > package.json; echo demo==1.0 > requirements.txt`,
			);
			if (owner === "pypi") fetchIndex.mockImplementation(npmRegistry(1000));
			const state = fromSearch({
				spec: owner === "npm" ? "pypi:demo==1.0" : "tiny",
				file: "package.json",
				lockfile: "off",
				"pypi:file": "requirements.txt",
				"pypi:lockfile": "off",
				experimental: "pypi",
				"dry-run": "",
			});
			const values = {
				...state.values,
				[owner + "File"]: undefined,
				ecosystem: owner === "npm" ? "pypi" : "npm",
			};
			const command = toDisplay({ ...state, values });
			const other = owner === "npm" ? "pypi" : "npm";
			expect(command).toContain("--" + other + ":lockfile off");
			expect(command).not.toContain("--" + owner + ":lockfile");
			expect(toDisplay(fromSearch(toSearch({ ...state, values })))).toBe(command);
			const result = await run(command);
			expect(result.exitCode).toBe(0);
		},
	);

	it("lists and recalls typed lines and commands the page ran", async () => {
		const output = await sessionOutput((session) => {
			session.submit("echo from-the-form");
			session.feed("echo typed\r");
			session.feed("\u001b[A\u001b[A\r");
			session.feed("history\r");
		});

		expect.soft(output.match(/\r\nfrom-the-form\r\n/g)).toHaveLength(2);
		expect
			.soft(output)
			.toContain(
				[
					"    1  echo from-the-form",
					"    2  echo typed",
					"    3  echo from-the-form",
					"    4  history",
				].join("\r\n"),
			);
	});

	it("starts with a sample manifest and no package.json", async () => {
		const output = await sessionOutput((session) => {
			session.submit("ls");
			session.submit(toDisplay(fromSearch({ "npm:file": `${HOME}/package.json` })));
		});

		expect.soft(output).toContain("\r\npackage.web.json\r\n");
		expect.soft(output).toMatch(/--npm:file.*Path does not exist/s);
	});

	it.each([
		["the sample", "package.web.json", undefined, /Resolving \d{2} specs/],
		[
			"an attached package.json",
			"package.json",
			'{"dependencies":{"tiny":"1.0.0"}}',
			/Package "tiny" was not found/,
		],
	])("reads %s as an npm manifest", async (_, name, content, expected) => {
		const output = await sessionOutput((session) => {
			if (content !== undefined) session.attach({ path: `${HOME}/${name}`, content });
			session.submit(`packall -f ${name} --dry-run`);
		});

		expect(output).toMatch(expected);
	});

	it("removes staging after Ctrl-C in a session during the wheel download", async () => {
		const index = await simpleIndex(requests);
		let aborted = false;
		const artifacts = createArtifactStore();
		const output = await sessionOutput((session) => {
			fetchIndex.mockImplementation((input, init) => {
				const url = input instanceof Request ? input.url : String(input);
				if (url !== WHEEL) return index(input, init);
				const signal =
					init?.signal ?? (input instanceof Request ? input.signal : undefined);
				return new Promise<Response>((_, reject) => {
					signal?.addEventListener("abort", () => {
						aborted = true;
						reject(new DOMException("Interrupted", "AbortError"));
					});
					session.feed("\u0003");
				});
			});
			session.submit(
				"packall pypi:demo==1.0 --experimental pypi --save-config cancelled.json --yes",
			);
			session.submit("ls -R /tmp; test ! -e cancelled.json && echo unsaved");
		}, artifacts);
		expect(aborted).toBe(true);
		expect(output).toContain("\r\nunsaved\r\n");
		expect(output).not.toMatch(/packall-[^\s/]+/);
		expect(artifacts.list()).toEqual([]);
	});

	it("forgets only the artifact replaced by a successful attachment", async () => {
		const artifacts = createArtifactStore();
		const output = await sessionOutput((session) => {
			session.submit("packall config init team.json");
			session.submit("packall config init other.json");
			session.attach({ path: HOME + "/team.json", content: '{"retries":4}' });
			session.submit("cat team.json");
		}, artifacts);
		expect(output).toContain('{"retries":4}');
		expect(artifacts.list().map((item) => item.path)).toEqual([HOME + "/other.json"]);
	});

	it.each(["absent.npmrc", "."])(
		"keeps JSON diagnostics for an unreadable configured npmrc %s",
		async (npmrc) => {
			const run = shell();
			await run(`echo '{"plugins":{"npm":{"npmrc":"${npmrc}"}}}' > team.json`);
			const baseline = await run("packall ms --no-config --json");
			const result = await run("packall ms --config team.json --json");
			expect(result.exitCode).toBe(1);
			expect(JSON.parse(result.stderr)).toMatchObject({
				ok: false,
				error: { code: "package_not_found" },
			});
			expect(result.stderr).toEqual(baseline.stderr);
		},
	);

	it.each([
		[[","], []],
		[["https://example.invalid,*"], []],
		[["https://example.invalid", "*"], ["*"]],
		[[], ["*"]],
	] as const)("restores effective approvals for %j", async (experimental, expected) => {
		const run = shell();
		await run(`echo '{"experimentalPolicy":"deny","experimental":["*"]}' > team.json`);
		const state = fromSearch({ config: "team.json", "print-config": "" });
		const original = { ...state, values: { ...state.values, experimental } };
		const before = await run(toDisplay(original));
		const after = await run(toDisplay(restore(original)));
		for (const result of [before, after]) {
			expect(JSON.parse(result.stdout).harness).toMatchObject({
				experimentalPolicy: "deny",
				experimental: expected,
			});
		}
	});

	it("restores effective platform overrides including separator-only input", async () => {
		const run = shell();
		await run(
			`echo '{"platform":["linux"],"plugins":{"pypi":{"python":["3.10"]}}}' > team.json`,
		);
		const state = fromSearch({ config: "team.json", "print-config": "" });
		const original = { ...state, values: { ...state.values, platform: [","] } };
		const before = await run(toDisplay(original));
		const after = await run(toDisplay(restore(original)));
		expect(before.exitCode).toBe(0);
		expect(JSON.parse(before.stdout)).toMatchObject({
			harness: { platform: [","] },
			sources: { harness: { platform: { kind: "cli" } } },
		});
		expect(after).toEqual(before);
	});

	it("restores Python separator-only input as a usage error", async () => {
		const run = shell();
		await run(
			`echo '{"platform":["linux"],"plugins":{"pypi":{"python":["3.10"]}}}' > team.json`,
		);
		const state = fromSearch({
			spec: "pypi:demo==1.0",
			config: "team.json",
			"dry-run": "",
			experimental: "pypi",
			json: "",
		});
		expect((await run(toDisplay(state))).exitCode).toBe(0);
		const original = { ...state, values: { ...state.values, python: [","] } };
		const before = await run(toDisplay(original));
		const after = await run(toDisplay(restore(original)));
		expect(before.exitCode).toBe(2);
		expect(after.exitCode).toBe(before.exitCode);
		expect(after.stderr).toBe(before.stderr);
	});

	it.each([
		[["https://example.invalid,*"], 2],
		[["https://example.invalid", "*"], 0],
	] as const)("preserves the deny policy decision for %j", async (experimental, exitCode) => {
		const run = shell();
		const state = fromSearch({
			spec: "pypi:demo==1.0",
			"experimental-policy": "deny",
			"dry-run": "",
			json: "",
		});
		const original = { ...state, values: { ...state.values, experimental } };
		const before = await run(toDisplay(original));
		const beforeRequests = [...requests];
		requests.length = 0;
		const after = await run(toDisplay(restore(original)));
		expect(before.exitCode).toBe(exitCode);
		expect(after.exitCode).toBe(exitCode);
		expect(after.stderr).toEqual(before.stderr);
		expect(requests).toEqual(beforeRequests);
		expect(requests.length > 0).toBe(exitCode === 0);
	});

	it("still accepts a legacy comma-separated link through the CLI", async () => {
		const query =
			"?spec=demo==1.0&ecosystem=pypi&platform=linux,win32&python=3.10,3.12&experimental=pypi,*&experimental-policy=deny&dry-run&json";
		const state = fromSearch(validateSearch(parseSearch(query)));
		const result = await shell()(toDisplay(state));
		expect(result.exitCode).toBe(0);
		expect(JSON.parse(result.stdout).experimental).toEqual(["pypi"]);
	});

	it("saves after success, keeps literal approvals and offers only finished files", async () => {
		const paths: string[] = [];
		const run = shell((files) => paths.push(...files.map((file) => file.path)));
		const state = fromSearch({
			"pypi:file": "requirements.txt",
			"pypi:lockfile": "off",
			"experimental-policy": "deny",
			experimental: "pypi:*",
			"save-config": "app/team.json",
			retries: "0",
			yes: "",
			json: "",
		});
		await run("echo demo==1.0 > requirements.txt");
		const command = toDisplay(state);
		expect((await run(command + " --dry-run")).exitCode).toBe(0);
		expect((await run("test -e app/team.json")).exitCode).toBe(1);
		const result = await run(command);
		expect(result.exitCode).toBe(0);
		expect(JSON.parse(result.stdout)).toMatchObject({ experimental: ["pypi"] });
		expect(JSON.parse((await run("cat app/team.json")).stdout)).toMatchObject({
			experimental: ["pypi:*"],
			experimentalPolicy: "deny",
			retries: 0,
		});
		expect(paths).toContain(HOME + "/app/team.json");
		expect(paths.some((path) => path.includes(".packall-"))).toBe(false);
		expect((await run("packall config validate --config app/team.json")).exitCode).toBe(0);
	});

	it("protects an existing virtual configuration on refusal or Ctrl-C", async () => {
		const run = shell(undefined, "\u0003");
		expect((await run("packall config init")).exitCode).toBe(0);
		const before = (await run("cat packall.config.json")).stdout;
		expect(before).toContain(bundleCommandInput.schemaUri);
		expect((await run("packall config init --yes --non-interactive")).exitCode).toBe(2);
		expect((await run("packall config init")).exitCode).toBe(130);
		expect((await run("cat packall.config.json")).stdout).toBe(before);
		expect(requests).toEqual([]);
	});

	const bundle = "pypib demo==1.0";
	const urls =
		"https://a.test/file\nhttps://FAKE:FAKE_SECRET@b.test/file https://FAKE:FAKE_\u001bTOKEN\r@c.test/file";
	const redacted =
		"https://a.test/file \ufffdhttps://<redacted>@b.test/file https://<redacted>@c.test/file";
	it.each([
		[
			"API version",
			{ version: `2.\u001b[2J\r\né ${urls}` },
			1,
			"Simple API 2.\ufffd[2J \ufffd \ufffdé",
		],
		[
			"wheel",
			{ hashes: { sha256: `ab\u009bH\u202ecd ${urls}` } },
			1,
			"expected: sha256-ab\ufffdH\ufffdcd",
		],
		["sidecar", { metadata: { sha256: `x\u0007y ${urls}` } }, 1, "expected: sha256-x\ufffdy"],
		[
			"warning",
			{ hashes: { "md5\u001b": `ab\u2028cd ${urls}` } },
			0,
			'no supported algorithm in "md5\ufffd-ab \ufffdcd',
		],
	] as const)(
		"keeps registry controls out of the terminal (%s)",
		async (_source, overrides, status, message) => {
			fetchIndex.mockImplementation(await simpleIndex(requests, overrides));
			const result = await shell()(bundle);
			expect.soft(result.exitCode).toBe(status);
			expect(result.printed).not.toContain("FAKE");
			expect(result.stderr).toContain(`${message} ${redacted}`);

			const json = await shell()(`${bundle} --json`);
			expect(json.exitCode).toBe(status);
			const summary = JSON.parse(json.printed);
			const hashes = summary.packages?.[0].files[0].hashes;
			const diagnostics = JSON.stringify(summary, (_, value: unknown) =>
				value === hashes ? undefined : value,
			);
			expect(diagnostics).not.toContain("FAKE");
			expect(summary.error?.message ?? summary.warnings.join("\n")).toContain(
				`${message} ${redacted}`,
			);
			expect(hashes).toEqual(status === 0 ? overrides.hashes : undefined);
		},
	);

	it("reads a sidecar with an unsupported hash without a warning", async () => {
		fetchIndex.mockImplementation(
			await simpleIndex(requests, { metadata: { "md5\u001b": "ab" } }),
		);
		const result = await shell()(bundle);
		expect(result.exitCode).toBe(0);
		expect(requests).toContain(`GET ${WHEEL}.metadata`);
		expect(result.stderr).not.toContain("warning:");
	});

	it.each(["--y=false", "-y false", "-qy=off", "-s=why", "-- -y"])(
		"does not mistake %s for a request to skip questions",
		async (flags) => {
			const result = await shell(undefined, "\u0003")("packall --wizard " + flags);
			expect.soft(result.exitCode).toBe(130);
			expect.soft(result.stderr).toContain("Current command");
		},
	);
	it.each([
		"https://FAKE_USER:FAKE_SECRET@mirror.invalid/",
		"npm:https://FAKE_USER:FAKE_SECRET@mirror.invalid/?key=FAKE_QUERY#FAKE_FRAGMENT",
		"https://a b:FAKE_SECRET@mirror.invalid/",
	])("redacts %s from the first wizard preview", async (registry) => {
		const result = await shell(
			undefined,
			"\u0003",
		)(`packall --wizard --registry '${registry}'`);
		expect.soft(result.exitCode).toBe(130);
		expect.soft(result.stdout).toBe("");
		expect.soft(result.stderr).toContain("Current command");
		expect.soft(result.stderr).toContain("<redacted>@mirror.invalid/");
		expect.soft(result.stderr + result.stdout).not.toContain("FAKE_");
		expect.soft(requests).toHaveLength(0);
	});

	it.each(["\u0003", "\u0004", "\u001b"])(
		"cancels the wizard on %j without starting a bundle",
		async (key) => {
			const result = await shell(undefined, key)("packall --wizard");
			expect.soft(result.exitCode).toBe(130);
			expect.soft(result.stdout).toBe("");
			expect.soft(result.stderr).toContain("Ecosystem");
			expect.soft(result.stderr).toContain("Input ended");
			expect.soft(requests).toHaveLength(0);
		},
	);

	describe.each(["", "--accessible"])("overwrite prompts with %s", (mode) => {
		it("keeps the original on Enter", async () => {
			const run = shell(undefined, "\r");
			expect((await run("echo original > 'demo==1.0.tgz'")).exitCode).toBe(0);
			const result = await run(bundle + " " + mode);
			expect.soft(result.exitCode).toBe(0);
			expect.soft(result.stdout).toBe("");
			expect.soft(result.stderr).toContain("Nothing written");
			expect.soft((await run("cat demo==1.0.tgz")).stdout.trim()).toBe("original");
		});
		it.each(["\u0003", "\u0004", "\u001b", ...(mode ? ["cancel\r", "2\u0004"] : [])])(
			"cancels on %j before writing",
			async (key) => {
				const run = shell(undefined, key);
				expect((await run("echo original > 'demo==1.0.tgz'")).exitCode).toBe(0);
				const result = await run(bundle + " " + mode);
				expect.soft(result.exitCode).toBe(130);
				expect.soft(result.stdout).toBe("");
				expect.soft(result.stderr).toContain("Replace it?");
				expect.soft(result.stderr).not.toContain("Nothing written");
				expect.soft(requests).not.toContain("GET " + WHEEL);
				expect.soft((await run("cat demo==1.0.tgz")).stdout.trim()).toBe("original");
			},
		);
	});
	it.each(["CI=true pypib", "echo input | pypib", "pypib < package.txt"])(
		"does not borrow the keyboard for %s",
		async (start) => {
			const run = shell();
			await run("echo payload > package.txt");
			expect((await run(bundle)).exitCode).toBe(0);
			const result = await run(`${start} demo==1.0 --interactive`);
			expect.soft(result.exitCode).toBe(1);
			expect.soft(result.stdout).toBe("");
			expect.soft(result.stderr).not.toContain("Replace it?");
			expect.soft(result.stderr).not.toContain("\u001b");
		},
	);

	it.each([
		["TERM=dumb ", "", 100],
		["", "--accessible", 100],
		["", "", 32],
	] as const)(
		"offers numbered choices with %s%s at %i columns",
		async (prefix, flags, columns) => {
			const run = shell(undefined, "99\r3\r", columns);
			expect((await run(bundle)).exitCode).toBe(0);
			const result = await run(`${prefix}${bundle} ${flags} | cat`);
			expect.soft(result.exitCode).toBe(0);
			expect.soft(result.stdout.trim()).toBe("demo==1.0.tgz");
			expect.soft(result.stderr).toContain("3. Replace this and all remaining");
			expect.soft(result.stderr).toContain("Invalid choice");
			expect.soft(result.stderr).toContain("1 replaced");
			expect.soft(result.stderr).not.toContain("\u001b");
		},
	);

	it.each([
		["NO_COLOR=1 ", ""],
		["", "--no-color"],
	])("keeps a live prompt on stderr under %s%s with piped stdout", async (prefix, flags) => {
		const run = shell(undefined, "\u001b[A\r");
		await run(bundle);
		const result = await run(`${prefix}${bundle} ${flags} | cat`);
		expect.soft(result.stderr).toContain("\u001b[2K");
		expect.soft(result.stderr).toContain("Replace it?");
		expect.soft(result.stderr).not.toMatch(/\[[\d;]*m/u);
		expect.soft(result.stdout.trim()).toBe("demo==1.0.tgz");
	});

	it("discovers plugins offline, then warns once for an unapproved explicit pack", async () => {
		const run = shell();
		const info = await run("packall plugin show pypi --json");
		expect(info.exitCode).toBe(0);
		expect(JSON.parse(info.stdout)).toMatchObject({ name: "pypi", experimental: true });
		expect(requests).toEqual([]);
		const result = await run("packall pack pypi:demo==1.0 --pypi:python 3.12 --dry-run --json");
		expect(result.exitCode).toBe(0);
		expect(result.stderr).toBe("");
		expect(
			JSON.parse(result.stdout).warnings.filter((warning: string) =>
				warning.includes("PyPI support is experimental"),
			),
		).toHaveLength(1);
	});

	it("refuses packall -e pypi under deny policy before any request", async () => {
		const { exitCode, stderr } = await shell()(
			"packall --experimental-policy deny -e pypi demo==1.0 --dry-run",
		);

		expect.soft(exitCode).toBe(2);
		expect.soft(stderr).toContain("Pass --experimental pypi to bundle from PyPI.");
		expect.soft(requests).toEqual([]);
	});

	it("reaches PyPI the same way under pypib and packall -e pypi", async () => {
		const commands = new Set<string>();
		const run = shell((artifacts) => {
			for (const artifact of artifacts) commands.add(artifact.command);
		});

		const fixed = await run("pypib demo==1.0 --layout flat --out a --yes");
		const fixedRequests = requests.splice(0);
		const chosen = await run(
			"packall --experimental pypi -e pypi demo==1.0 --layout flat --out b --yes",
		);
		const listed = await run("find a b -name '*.whl'");

		expect.soft([fixed.exitCode, chosen.exitCode]).toEqual([0, 0]);
		expect.soft(fixedRequests).toEqual(requests);
		expect.soft(requests).toContain(`GET ${WHEEL}`);
		expect.soft(listed.printed.trim().split("\n")).toHaveLength(2);
		expect
			.soft([...commands])
			.toEqual([
				"pypib demo==1.0 --layout flat --out a --yes",
				"packall --experimental pypi -e pypi demo==1.0 --layout flat --out b --yes",
			]);
	});

	it.each([
		["requirements.txt", "demo==1.0\n"],
		[
			"pyproject.toml",
			'[project]\nname = "app"\nversion = "0.1"\ndependencies = ["demo==1.0"]\n',
		],
	])("bundles what a %s in the shell names", async (name, content) => {
		const run = shell();

		await run(`printf '%s' '${content}' > ${name}`);
		const { exitCode, printed } = await run(`pypib -f ${name} --layout flat --yes`);

		expect.soft(exitCode).toBe(0);
		expect.soft(printed).toContain("demo-1.0-py3-none-any.whl");
	});
});
