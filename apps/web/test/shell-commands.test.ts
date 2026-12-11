import { Bash } from "just-bash/browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CommandOptions } from "../src/features/runner/shell/commands";
import { shellCommands } from "../src/features/runner/shell/commands";

const HOME = "/home/user";

/** A shell with the runner's commands, returning everything a line printed. */
const shell = (onArtifacts: CommandOptions["onArtifacts"] = () => {}) => {
	let written = "";

	const bash = new Bash({ cwd: HOME, env: { HOME, PWD: HOME } });
	for (const command of shellCommands({
		write: (text) => void (written += text),
		columns: () => 80,
		rows: () => 24,
		input: { acquire: () => () => {} },
		onArtifacts,
		onDownload: () => {},
		signal: () => undefined,
	})) {
		bash.registerCommand(command);
	}

	return async (line: string) => {
		written = "";
		const result = await bash.exec(line, { cwd: HOME, env: { PWD: HOME } });
		return { exitCode: result.exitCode, printed: written + result.stdout };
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
const simpleIndex = async (requests: Array<string>): Promise<typeof globalThis.fetch> => {
	const wheel = "not a real wheel";
	const metadata = "Metadata-Version: 2.1\nName: demo\nVersion: 1.0\n";
	const page = {
		meta: { "api-version": "1.1" },
		name: "demo",
		versions: ["1.0"],
		files: [
			{
				filename: "demo-1.0-py3-none-any.whl",
				url: WHEEL,
				hashes: { sha256: await sha256(wheel) },
				"core-metadata": { sha256: await sha256(metadata) },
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

describe("the CLI's commands in the terminal", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it.each(["packall", "npmb", "pypib"])("runs %s under its own name", async (name) => {
		const { printed, exitCode } = await shell()(`${name} --help`);

		expect.soft(exitCode).toBe(0);
		expect.soft(printed).toContain(`${name} [flags]`);
	});

	it("reaches PyPI the same way under pypib and packall -e pypi", async () => {
		const requests: Array<string> = [];
		const commands = new Set<string>();
		vi.stubGlobal("fetch", await simpleIndex(requests));
		const run = shell((artifacts) => {
			for (const artifact of artifacts) commands.add(artifact.command);
		});

		const fixed = await run("pypib demo==1.0 --layout flat --out a --yes");
		const fixedRequests = requests.splice(0);
		const chosen = await run("packall -e pypi demo==1.0 --layout flat --out b --yes");
		const listed = await run("find a b -name '*.whl'");

		expect.soft([fixed.exitCode, chosen.exitCode]).toEqual([0, 0]);
		expect.soft(fixedRequests).toEqual(requests);
		expect.soft(requests).toContain(`GET ${WHEEL}`);
		expect.soft(listed.printed.trim().split("\n")).toHaveLength(2);
		expect
			.soft([...commands])
			.toEqual([
				"pypib demo==1.0 --layout flat --out a --yes",
				"packall -e pypi demo==1.0 --layout flat --out b --yes",
			]);
	});

	it.each([
		["requirements.txt", "demo==1.0\n"],
		[
			"pyproject.toml",
			'[project]\nname = "app"\nversion = "0.1"\ndependencies = ["demo==1.0"]\n',
		],
	])("bundles what a %s in the shell names", async (name, content) => {
		vi.stubGlobal("fetch", await simpleIndex([]));
		const run = shell();

		await run(`printf '%s' '${content}' > ${name}`);
		const { exitCode, printed } = await run(`pypib -f ${name} --layout flat --yes`);

		expect.soft(exitCode).toBe(0);
		expect.soft(printed).toContain("demo-1.0-py3-none-any.whl");
	});
});
