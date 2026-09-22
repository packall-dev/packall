/**
 * What the Node packing backend must never do.
 *
 * The archive is the deliverable, and the failures worth a test here are the
 * ones it can carry silently: a bundle that reports success and holds the wrong
 * bytes cannot be checked again by whoever opens it.
 */
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { list, extract } from "tar";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createArchive } from "../src/archive.js";
import { layerArchiver } from "../src/node/index.js";
import * as Progress from "../src/progress.js";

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
const entriesOf = async (archive: string): Promise<ReadonlyArray<string>> => {
	const entries: Array<string> = [];
	await list({
		file: archive,
		onReadEntry: (entry) => void entries.push(`${entry.type} ${entry.path}`),
	});
	return entries;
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

	/**
	 * node-tar takes `dev:ino` as identity and would otherwise point the second
	 * path at the first. It is right about these two files and wrong whenever the
	 * platform's inode numbers are not unique — Windows reports the same `ino`
	 * for different files, which put one package's bytes under another package's
	 * name. Refusing the aliasing outright is what makes that impossible, so the
	 * archive describes content and never the filesystem it was packed from.
	 */
	it("writes both paths in full rather than aliasing one to the other", async () => {
		const outPath = join(workDir, "bundle.tgz");
		await pack(stage(), ["first", "second"], outPath);

		const entries = await entriesOf(outPath);
		expect(entries.filter((entry) => entry.startsWith("Link"))).toEqual([]);
		expect(entries.filter((entry) => entry.startsWith("SymbolicLink"))).toEqual([]);
		expect(entries).toContain("File first/-/first-1.0.0.tgz");
		expect(entries).toContain("File second/-/second-1.0.0.tgz");
	});

	it("extracts to two independent files, each holding its own bytes", async () => {
		const outPath = join(workDir, "bundle.tgz");
		await pack(stage(), ["first", "second"], outPath);

		const target = join(workDir, "extracted");
		mkdirSync(target);
		await extract({ file: outPath, cwd: target });

		for (const name of ["first", "second"]) {
			const path = join(target, name, "-", `${name}-1.0.0.tgz`);
			expect(readFileSync(path, "utf8")).toBe("tarball bytes");
		}
	});
});
