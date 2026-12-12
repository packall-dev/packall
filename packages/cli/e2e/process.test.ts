import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readdirSync } from "node:fs";
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";

import { SIMPLE_JSON } from "@packall/pypi";

const packages = { packall: "cli", npmb: "npm", pypib: "pypi" };
const wheel = "demo-1.0-py3-none-any.whl";
const archive = "sample@1.0.0.tgz";
const requests: string[] = [];
let cwd: string;
let registry: string;
let interrupt: (() => void) | undefined;
let staged = false;

const server = createServer(({ url = "" }, response) => {
	requests.push(url);
	switch (url) {
		case "/":
		case "/simple/":
			return response.end("{}");
		case "/sample":
			return response.end(
				JSON.stringify({
					name: "sample",
					"dist-tags": { latest: "1.0.0" },
					versions: {
						"1.0.0": {
							name: "sample",
							version: "1.0.0",
							deprecated: "use another package",
							dist: { tarball: registry + archive },
						},
					},
				}),
			);
		case "/simple/demo/":
			response.setHeader("content-type", SIMPLE_JSON);
			return response.end(
				JSON.stringify({
					meta: { "api-version": "1.1" },
					name: "demo",
					files: [
						{
							filename: wheel,
							url: registry + wheel,
							"core-metadata": true,
							hashes: { sha256: createHash("sha256").update("wheel").digest("hex") },
						},
					],
				}),
			);
		case "/" + wheel + ".metadata":
			return response.end("Metadata-Version: 2.1\nName: demo\nVersion: 1.0\n");
		case "/" + wheel:
			return response.end("wheel");
		case "/" + archive:
			if (interrupt) return interrupt();
			return response.end("tarball");
		default:
			return response.writeHead(404).end();
	}
});

beforeAll(async () => {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Missing registry address");
	registry = `http://127.0.0.1:${address.port}/`;
});

afterAll(() => {
	server.close();
	server.closeAllConnections();
});

beforeEach(async () => {
	cwd = await realpath(await mkdtemp(join(tmpdir(), "packall-process-")));
	requests.length = 0;
});

afterEach(async () => {
	interrupt = undefined;
	await rm(cwd, { recursive: true, force: true });
});

// Keep stdout piped. Only advertise terminal capabilities on the two prompt streams.
const terminal =
	"Object.assign(process.stdin,{isTTY:true,setRawMode(){}});process.stderr.isTTY=true";
// Windows child.kill terminates the process without delivering a catchable signal.
const windowsSignal =
	process.platform === "win32" ? 'process.stdin.once("data", () => process.emit("SIGINT"))' : "";
// Let a timed-out child release its working directory before Vitest tears it down.
const childTimeoutMs = 60_000;
const timeoutMs = childTimeoutMs + 5000;

const run = async (
	bin: keyof typeof packages,
	args: readonly string[],
	mode?: "enter" | "cancel" | "ci" | "interrupt",
) => {
	const file = join(import.meta.dirname, "../..", packages[bin], "dist/bin", bin + ".js");
	const preload = mode === "interrupt" ? windowsSignal : mode ? terminal : "";
	const child = spawn(
		process.execPath,
		[
			...(preload ? ["--import", "data:text/javascript," + encodeURIComponent(preload)] : []),
			file,
			...args,
		],
		{
			cwd,
			timeout: childTimeoutMs,
			killSignal: "SIGKILL",
			env: {
				HOME: cwd,
				USERPROFILE: cwd,
				TEMP: cwd,
				TMP: cwd,
				TMPDIR: cwd,
				CI: mode === "ci" ? "true" : "",
				NPM_CONFIG_REGISTRY: registry,
			},
		},
	);
	if (mode === "interrupt")
		interrupt = () => {
			staged = readdirSync(cwd).some((name) => name.startsWith("packall-"));
			if (process.platform === "win32") child.stdin.end("signal");
			else child.kill("SIGINT");
		};
	const stdout = text(child.stdout);
	let stderr = "";
	child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
		stderr += chunk;
		if (
			(mode === "enter" || mode === "cancel") &&
			!child.stdin.writableEnded &&
			stderr.includes("Keep the existing file")
		) {
			child.stdin.end(mode === "enter" ? "\r" : "\x03");
		}
	});
	await once(child, "close");
	return { status: child.exitCode, stdout: await stdout, stderr };
};

it.each(["packall", "npmb", "pypib"] as const)(
	"%s handles help and version offline before validating files",
	async (bin) => {
		const args = [
			"--file",
			"missing",
			"--registry",
			registry,
			...(bin === "pypib" ? [] : ["--npmrc", "absent"]),
		];
		const help = await run(bin, [...args, "--help"]);
		expect(help).toEqual({
			status: 0,
			stderr: "",
			stdout: expect.stringContaining(bin + " [flags]"),
		});
		const version = await run(bin, [...args, "--version"]);
		expect(version).toEqual({
			status: 0,
			stderr: "",
			stdout: expect.stringMatching(new RegExp(`^${bin} v\\S+\\n$`)),
		});
		expect(requests).toEqual([]);
		expect(await readdir(cwd)).toEqual([]);
	},
	2 * timeoutMs,
);

it(
	"keeps help out of a JSON parser error",
	async () => {
		const result = await run("pypib", ["--json", "--typo"]);
		expect(result).toMatchObject({ status: 2, stdout: "" });
		expect(JSON.parse(result.stderr)).toMatchObject({
			ok: false,
			error: { code: "unknown_flag" },
		});
		expect(requests).toEqual([]);
	},
	timeoutMs,
);

it(
	"reports both ecosystems and their actual destinations in one JSON result",
	async () => {
		const result = await run("packall", [
			"sample",
			"pypi:demo==1.0",
			"--registry",
			"pypi:" + registry + "simple/",
			"--json",
			"--log-level",
			"all",
			"--out",
			"out",
		]);
		expect(result).toMatchObject({ status: 0, stderr: "" });
		const outDir = join(cwd, "out");
		expect(JSON.parse(result.stdout)).toMatchObject({
			ok: true,
			outcome: "written",
			outDir,
			totals: { artifacts: 2, packages: 2 },
			roots: expect.arrayContaining([
				expect.objectContaining({ ecosystem: "npm" }),
				expect.objectContaining({ ecosystem: "pypi" }),
			]),
		});
		expect((await readdir(outDir)).toSorted()).toEqual(["pypi+demo==1.0.tgz", archive]);
	},
	timeoutMs,
);

it.each([
	[["--quiet", "--log-level", "all"], false],
	[["--log-level", "error"], true],
] as const)(
	"keeps warnings, the receipt and paths under %j",
	async (flags, progress) => {
		const result = await run("npmb", ["sample", ...flags, "--out", "out"]);
		expect(result).toMatchObject({ status: 0, stdout: "./out/" + archive + "\n" });
		expect(result.stderr.includes("Resolving")).toBe(progress);
		expect(result.stderr).toContain("use another package");
		expect(result.stderr).toContain("1 artifact in ./out");
	},
	timeoutMs,
);

it(
	"refuses a collision even with --yes in JSON mode",
	async () => {
		await writeFile(join(cwd, archive), "original");
		const result = await run("npmb", ["sample", "--json", "--yes"]);
		expect(result).toMatchObject({ status: 1, stdout: "" });
		expect(JSON.parse(result.stderr)).toMatchObject({
			ok: false,
			error: { code: "output_exists", context: { files: [archive] } },
		});
		expect(await readFile(join(cwd, archive), "utf8")).toBe("original");
	},
	timeoutMs,
);

it.each(["ci", "enter", "cancel"] as const)(
	"handles a collision with a terminal and piped stdout (%s)",
	async (mode) => {
		await writeFile(join(cwd, archive), "original");
		const result = await run("npmb", ["sample", "--no-color"], mode);
		expect(result.stdout).toBe("");
		expect(result.status).toBe({ ci: 1, enter: 0, cancel: 130 }[mode]);
		expect(result.stderr.includes("Keep the existing file")).toBe(mode !== "ci");
		expect(result.stderr.includes("Nothing written: kept 1 existing file in .")).toBe(
			mode === "enter",
		);
		expect(await readFile(join(cwd, archive), "utf8")).toBe("original");
	},
	timeoutMs,
);

it(
	"interrupts a pending download and removes the staging tree",
	async () => {
		const result = await run("packall", ["sample", "--json"], "interrupt");
		expect(staged).toBe(true);
		expect(requests).toContain("/" + archive);
		expect(result).toEqual({ status: 130, stdout: "", stderr: "" });
		expect(await readdir(cwd)).toEqual([]);
	},
	timeoutMs,
);
