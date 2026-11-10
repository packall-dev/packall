import {
	chmodSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

import { NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { isPlatformError } from "effect/PlatformError";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createArchive } from "../src/archive.js";
import { ArchiveError } from "../src/errors.js";
import { layerArchiver } from "../src/node/index.js";
import * as Progress from "../src/progress.js";
import { defined } from "./defined.js";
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

	// Between the two packs the files' times on disk move, which must not reach
	// the archive.
	it("writes the same bytes for the same tree", async () => {
		const cwd = tree({ "lib/-/lib-1.0.0.tgz": "lib", "app/-/app-1.0.0.tgz": "app" });
		const first = join(workDir, "first.tgz");
		const second = join(workDir, "second.tgz");
		await pack(cwd, ["lib", "app"], first);
		utimesSync(join(cwd, "lib", "-", "lib-1.0.0.tgz"), new Date(2001, 0), new Date(2001, 0));
		await pack(cwd, ["app", "lib"], second);

		expect(readFileSync(second).equals(readFileSync(first))).toBe(true);
	});

	it("gives every entry the same mode, owner and time, whatever the disk says", async () => {
		const cwd = tree({ "app/-/app-1.0.0.tgz": "app" });
		chmodSync(join(cwd, "app", "-", "app-1.0.0.tgz"), 0o755);
		utimesSync(join(cwd, "app", "-", "app-1.0.0.tgz"), new Date(2001, 0), new Date(2001, 0));
		const outPath = join(workDir, "bundle.tgz");
		await pack(cwd, ["app"], outPath);

		expect(
			(await readTar(outPath)).map(({ type, mode, uid, gid, mtime }) => ({
				type,
				mode,
				uid,
				gid,
				mtime,
			})),
		).toEqual([
			{ type: "Directory", mode: 0o755, uid: 0, gid: 0, mtime: 0 },
			{ type: "Directory", mode: 0o755, uid: 0, gid: 0, mtime: 0 },
			{ type: "File", mode: 0o644, uid: 0, gid: 0, mtime: 0 },
		]);
	});

	// Read by hand rather than through a decoder, so a header the encoder and
	// decoder agree on wrongly still fails here: USTAR's magic, and the checksum
	// every reader checks, the sum of the block with its own field as spaces.
	it("writes a USTAR header any tar reader accepts", async () => {
		const cwd = tree({ "notes.txt": "hello" });
		const outPath = join(workDir, "bundle.tgz");
		await pack(cwd, ["notes.txt"], outPath);

		const header = gunzipSync(readFileSync(outPath)).subarray(0, 512);
		const field = (start: number, length: number) =>
			header
				.subarray(start, start + length)
				.toString("latin1")
				.replace(/\0.*$/s, "");
		const sum = header.reduce(
			(total, byte, at) => total + (at >= 148 && at < 156 ? 0x20 : byte),
			0,
		);

		expect.soft(field(0, 100)).toBe("notes.txt");
		expect.soft(field(156, 1)).toBe("0");
		expect.soft(header.subarray(257, 265).toString("latin1")).toBe("ustar\u000000");
		expect.soft(Number.parseInt(field(124, 12), 8)).toBe(5);
		expect.soft(Number.parseInt(field(148, 8), 8)).toBe(sum);
	});

	// zlib writes the system it was built for into the gzip header, which would
	// make the same tree pack differently on Windows and Linux.
	it("names no operating system in the gzip header", async () => {
		const cwd = tree({ "notes.txt": "hello" });
		const outPath = join(workDir, "bundle.tgz");
		await pack(cwd, ["notes.txt"], outPath);

		expect(readFileSync(outPath)[9]).toBe(255);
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

	// Small files are read ahead and a big one streams; both kinds have to land
	// in order, each with its own bytes.
	it("keeps order and content across files read whole and streamed", async () => {
		const big = "b".repeat(3 * 1024 * 1024);
		const cwd = tree({ "a.tgz": "a", "b.tgz": big, "c.tgz": "c", "d.tgz": "d" });
		const outPath = join(workDir, "bundle.tgz");
		await pack(cwd, ["a.tgz", "b.tgz", "c.tgz", "d.tgz"], outPath);

		const entries = await readTar(outPath);

		expect(entries.map(({ path, bytes }) => [path, new TextDecoder().decode(bytes)])).toEqual([
			["a.tgz", "a"],
			["b.tgz", big],
			["c.tgz", "c"],
			["d.tgz", "d"],
		]);
	});
});

describe("archiver — gzip level and failures", () => {
	const packWith = (cwd: string, entries: ReadonlyArray<string>, gzipLevel?: number) =>
		Effect.runPromise(
			Effect.flip(
				createArchive({
					cwd,
					entries,
					outPath: join(workDir, "bundle.tgz"),
					gzipLevel,
				}).pipe(
					Effect.provide(
						Layer.mergeAll(layerArchiver, Progress.layerSilent, NodeServices.layer),
					),
				),
			),
		);

	it("compresses at the level it is given", async () => {
		const cwd = tree({ "notes.txt": "the same line again and again\n".repeat(2000) });
		const sizes = await Promise.all(
			[0, 9].map(async (gzipLevel) => {
				const outPath = join(workDir, `level-${gzipLevel}.tgz`);
				await Effect.runPromise(
					createArchive({ cwd, entries: ["notes.txt"], outPath, gzipLevel }).pipe(
						Effect.provide(
							Layer.mergeAll(layerArchiver, Progress.layerSilent, NodeServices.layer),
						),
					),
				);
				return statSync(outPath).size;
			}),
		);

		expect(sizes[1]).toBeLessThan(defined(sizes[0]) / 10);
	});

	// The tar reaches zlib through a web stream and back, and the failure that
	// stopped it has to come out the other side as itself.
	it("fails with the filesystem's error for an entry that is not there", async () => {
		const error = await packWith(tree({ "notes.txt": "hello" }), ["notes.txt", "missing"]);

		expect.soft(isPlatformError(error)).toBe(true);
		expect.soft(isPlatformError(error) && error.reason._tag).toBe("NotFound");
	});

	it("fails with an ArchiveError for a level zlib does not have", async () => {
		const error = await packWith(tree({ "notes.txt": "hello" }), ["notes.txt"], 99);

		expect(error).toBeInstanceOf(ArchiveError);
	});
});
