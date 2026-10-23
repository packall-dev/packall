import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodePath, NodeServices } from "@effect/platform-node";
import { Command } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Transport, Tty } from "@packall/cli-core";
import { TransportFailureVisibility } from "@packall/core";
import { layerArchiver } from "@packall/core/node";
import { pypibCommand } from "../src/command/pypib.js";
import { DEFAULT_INDEX } from "../src/registry.js";
import { makeFakeIndex } from "./fake-index.js";
import { recorded } from "./fixtures.js";

const WHEEL = "requests-2.32.3-py3-none-any.whl";
const SDIST = "requests-2.32.3.tar.gz";

const nodePath = Effect.runSync(
	Effect.provide(
		Effect.gen(function* () {
			return yield* Path.Path;
		}),
		NodePath.layer,
	),
);

let dir = "";
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "packall-pypib-"));
});
afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

/** Runs `pypib` against an index at pypi.org's URL that holds the recorded projects. */
const pypib = async (argv: ReadonlyArray<string>) => {
	const index = makeFakeIndex([recorded("requests")], { indexUrl: DEFAULT_INDEX });
	const lines: Array<string> = [];
	const capturing: Console.Console = Object.assign(Object.create(globalThis.console), {
		log: (...parts: ReadonlyArray<unknown>) => void lines.push(parts.join(" ")),
		error: (...parts: ReadonlyArray<unknown>) => void lines.push(parts.join(" ")),
	});

	await Command.runWith(pypibCommand, { version: "test" })(argv).pipe(
		Effect.ignore,
		Effect.provideService(Console.Console, capturing),
		Effect.provide(
			Layer.mergeAll(
				NodeServices.layer,
				layerArchiver,
				Layer.succeed(Tty)({
					isInteractive: false,
					canPrompt: false,
					platform: process.platform,
					columns: 80,
					write: (text) => void lines.push(text),
					writeOut: (text) => void lines.push(text),
					exit: () => {},
					cwd: dir,
					path: nodePath,
				}),
				Layer.succeed(Transport)({
					layerFor: () => Layer.succeed(HttpClient.HttpClient)(index.client),
					canProbeRoot: true,
					failureVisibility: TransportFailureVisibility.Detailed,
				}),
			),
		),
		Effect.runPromise,
	);

	return { printed: lines.join("\n"), log: index.log };
};

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

describe("pypib", () => {
	it("requests==2.32.3 --layout flat writes each file under the name the index served it as, checked against its sha256", async () => {
		const out = join(dir, "out");
		const { printed } = await pypib(["requests==2.32.3", "--layout", "flat", "--out", out]);
		const manifest = JSON.parse(await readFile(join(out, "bundle-manifest.json"), "utf8"));
		const files = recorded("requests").files;

		expect.soft(printed).not.toContain("could not be verified");
		expect
			.soft((await readdir(out)).toSorted())
			.toEqual(["IMPORT.md", "bundle-manifest.json", SDIST, WHEEL].toSorted());
		expect
			.soft(
				await Promise.all([WHEEL, SDIST].map((filename) => readFile(join(out, filename)))),
			)
			.toEqual([WHEEL, SDIST].map((filename) => Buffer.from(files.get(filename) ?? [])));
		expect.soft(manifest.registry).toEqual({ kind: "pypi", url: DEFAULT_INDEX });
		expect.soft(manifest.requested).toEqual(["requests==2.32.3"]);
		expect
			.soft(
				manifest.packages.map((entry: Record<string, unknown>) => [
					entry["name"],
					entry["version"],
					entry["path"],
					entry["hashes"],
				]),
			)
			.toEqual(
				[WHEEL, SDIST].map((filename) => [
					"requests",
					"2.32.3",
					filename,
					{ sha256: sha256(files.get(filename) ?? new Uint8Array()) },
				]),
			);
	});

	it("prints the package as PyPI writes it, and the command that reproduces the run", async () => {
		const { printed, log } = await pypib(["requests==2.32.3", "--layout", "flat", "--dry-run"]);
		const lines = printed.split("\n").map((line) => line.trim());

		expect.soft(lines).toContain("requests → 2.32.3  (1 package in closure)");
		expect.soft(lines).toContain("pypib requests==2.32.3 --layout flat");
		expect.soft(lines).toContain("packall --ecosystem pypi requests==2.32.3 --layout flat");
		expect.soft(log).toEqual([DEFAULT_INDEX, `${DEFAULT_INDEX}requests/`]);
	});

	it("reads two spellings of one project as one spec, under its normalized name", async () => {
		const { printed } = await pypib(["Requests==2.32.3", "requests==2.32.3", "--dry-run"]);
		const lines = printed.split("\n").map((line) => line.trim());

		expect.soft(printed).toContain("1 package would be bundled");
		expect.soft(lines).toContain("pypib requests==2.32.3");
	});

	it("refuses a spec that is not an exact pin before asking the index", async () => {
		const { printed, log } = await pypib(["requests>=2.31", "--dry-run"]);

		expect
			.soft(printed)
			.toContain("only an exact pin such as requests==2.32.3 is supported for PyPI yet");
		expect.soft(log).toEqual([]);
	});

	it("refuses --file, saying Python input files are not supported yet", async () => {
		const { printed } = await pypib(["--file", import.meta.filename, "--dry-run"]);

		expect(printed).toContain("Python input files are not supported yet");
	});
});
