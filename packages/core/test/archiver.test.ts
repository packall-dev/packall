import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createArchive } from "../src/archive.js";
import { layerArchiver } from "../src/node/index.js";
import * as Progress from "../src/progress.js";
import { readTar } from "./read-tar.js";

let workDir: string;

beforeEach(() => {
	workDir = mkdtempSync(join(tmpdir(), "packall-archiver-"));
});

afterEach(() => {
	rmSync(workDir, { recursive: true, force: true });
});

const pack = (cwd: string, entries: ReadonlyArray<string>, outPath: string) =>
	Effect.runPromise(
		createArchive({ cwd, entries, outPath }).pipe(
			Effect.provide(Layer.mergeAll(layerArchiver, Progress.layerSilent, NodeServices.layer)),
		),
	);

/** Every entry in an archive, as its type and path. */
const entriesOf = async (archive: string): Promise<ReadonlyArray<string>> =>
	(await readTar(archive)).map((entry) => `${entry.type} ${entry.path}`);

/** `files` written under a fresh directory, by path relative to it. */
const tree = (files: Record<string, string>): string => {
	const root = join(workDir, "tree");
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(join(root, path, ".."), { recursive: true });
		writeFileSync(join(root, path), text);
	}
	return root;
};

describe("archiver — hard links are never written as links", () => {
	// Two paths sharing one inode, which is what the staging tree looks like:
	// `per-spec` hard-links each downloaded tarball into the root it packs.
	const stage = (): string => {
		const source = join(workDir, "source.tgz");
		writeFileSync(source, "tarball bytes");

		for (const name of ["first", "second"]) {
			mkdirSync(join(workDir, "tree", name, "-"), { recursive: true });
			linkSync(source, join(workDir, "tree", name, "-", `${name}-1.0.0.tgz`));
		}

		return join(workDir, "tree");
	};

	// Windows reports the same `ino` for different files often enough that a
	// writer taking `dev:ino` as identity put one package's bytes under another
	// package's name. Each file is written whole, so the archive describes
	// content and never the filesystem it was packed from.
	it("writes each path as a file holding its own bytes", async () => {
		const outPath = join(workDir, "bundle.tgz");
		await pack(stage(), ["first", "second"], outPath);

		const entries = await readTar(outPath);
		const files = entries.filter((entry) => entry.path.endsWith(".tgz"));

		expect.soft(entries.filter((entry) => entry.type === "Hardlink")).toEqual([]);
		expect.soft(entries.filter((entry) => entry.type === "Symlink")).toEqual([]);
		expect
			.soft(
				files.map((entry) => [
					entry.type,
					entry.path,
					new TextDecoder().decode(entry.bytes),
				]),
			)
			.toEqual([
				["File", "first/-/first-1.0.0.tgz", "tarball bytes"],
				["File", "second/-/second-1.0.0.tgz", "tarball bytes"],
			]);
	});
});

describe("archiver — the archive is the tree, in one order", () => {
	it("writes each directory before its contents, sorted at every level", async () => {
		const cwd = tree({ "b/z.tgz": "z", "b/a.tgz": "a", "a/-/c.tgz": "c", "README.md": "r" });
		const outPath = join(workDir, "bundle.tgz");
		await pack(cwd, ["b", "README.md", "a"], outPath);

		expect(await entriesOf(outPath)).toEqual([
			"File README.md",
			"Directory a/",
			"Directory a/-/",
			"File a/-/c.tgz",
			"Directory b/",
			"File b/a.tgz",
			"File b/z.tgz",
		]);
	});

	it("writes the same bytes for the same tree", async () => {
		const cwd = tree({ "lib/-/lib-1.0.0.tgz": "lib", "app/-/app-1.0.0.tgz": "app" });
		const first = join(workDir, "first.tgz");
		const second = join(workDir, "second.tgz");
		await pack(cwd, ["lib", "app"], first);
		await pack(cwd, ["app", "lib"], second);

		expect(readFileSync(second).equals(readFileSync(first))).toBe(true);
	});

	// A scoped registry path routinely passes tar's 100-byte name field. The
	// writer has to split it into the USTAR prefix, or add a PAX record, for
	// npm to read the name back whole.
	it("keeps a path longer than 100 bytes whole", async () => {
		const scoped = `@${"s".repeat(40)}/${"n".repeat(50)}/-/${"n".repeat(50)}-1.0.0.tgz`;
		const cwd = tree({ [scoped]: "scoped" });
		const outPath = join(workDir, "bundle.tgz");
		await pack(cwd, [`@${"s".repeat(40)}`], outPath);

		expect(scoped.length).toBeGreaterThan(100);
		expect(await entriesOf(outPath)).toContain(`File ${scoped}`);
	});
});
