/**
 * The browser tar writer, against the failure that has already happened once.
 *
 * `packages/core/src/node/archiver.ts` documents at length why scoped packages
 * broke `node-tar`: a leading `@` in a file list means "splice in that other
 * archive", so `@esbuild` silently became `esbuild` — the unscoped package
 * sitting right next to it — and scoped tarballs went missing from bundles
 * that reported success. Nobody would find out until an install failed behind
 * a firewall.
 *
 * That was a different library with a different convention, and this writer
 * cannot repeat it in the same way. It can repeat it in *some* way, which is
 * why the plan said the browser layer must be held to the same test rather
 * than argued to be safe. So: pack a scoped tree, unpack it, and check the
 * names came back.
 *
 * The rest is reproducibility, which is the other thing a bundle is judged on
 * — a security team diffing two builds of the same input needs them to be the
 * same bytes.
 */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InMemoryFs } from "just-bash/browser";
import { unpackTar } from "modern-tar";
import { describe, expect, it } from "vitest";

import { Archiver } from "@packall/core";
import { layerArchiver } from "../src/lib/browser/archiver";
import { layerFileSystem } from "../src/lib/browser/file-system";

const STAGE = "/stage";
const OUT = "/bundle.tgz";

/** Stages a tree, packs its top-level entries, and reads the archive back. */
const pack = async (files: Record<string, string>) => {
	const fileSystem = new InMemoryFs();

	// Sequential on purpose: these are nested directories, and creating them in
	// parallel is a race the point of the test does not need.
	await Object.entries(files).reduce(
		(done, [path, content]) =>
			done.then(() =>
				fileSystem
					.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true })
					.then(() => fileSystem.writeFile(path, content)),
			),
		Promise.resolve(),
	);

	const entries = await fileSystem.readdir(STAGE);

	const result = await Effect.runPromise(
		Effect.gen(function* () {
			const archiver = yield* Archiver;
			return yield* archiver.create({ cwd: STAGE, entries, outPath: OUT });
		}).pipe(
			Effect.provide(
				Layer.mergeAll(layerArchiver, layerFileSystem(fileSystem, { cwd: "/" })),
			),
			Effect.orDie,
		),
	);

	return { result, archive: await fileSystem.readFileBuffer(OUT) };
};

/** The archive's entry names, in the order they were written. */
const namesIn = async (archive: Uint8Array): Promise<ReadonlyArray<string>> => {
	const stream = new Blob([archive.slice()])
		.stream()
		.pipeThrough(new DecompressionStream("gzip"));
	const tar = await new Response(stream).arrayBuffer();

	return (await unpackTar(tar)).map((entry) => entry.header.name);
};

describe("layerArchiver", () => {
	it("keeps a scoped package's `@` in the entry name", async () => {
		const { archive } = await pack({
			[`${STAGE}/@babel/code-frame-8.0.0.tgz`]: "scoped",
			[`${STAGE}/ms-2.1.3.tgz`]: "unscoped",
			[`${STAGE}/packall.json`]: "{}",
		});

		expect(await namesIn(archive)).toEqual([
			"@babel/",
			"@babel/code-frame-8.0.0.tgz",
			"ms-2.1.3.tgz",
			"packall.json",
		]);
	});

	it("walks directories rather than trying to read them", async () => {
		const { archive } = await pack({
			[`${STAGE}/roots/0/ms/ms-2.1.3.tgz`]: "tarball",
			[`${STAGE}/roots/0/packall.json`]: "{}",
		});

		expect(await namesIn(archive)).toEqual([
			"roots/",
			"roots/0/",
			"roots/0/ms/",
			"roots/0/ms/ms-2.1.3.tgz",
			"roots/0/packall.json",
		]);
	});

	it("round-trips content unchanged", async () => {
		const { archive } = await pack({ [`${STAGE}/notes.txt`]: "hello" });

		const stream = new Blob([archive.slice()])
			.stream()
			.pipeThrough(new DecompressionStream("gzip"));
		const entries = await unpackTar(await new Response(stream).arrayBuffer());

		expect(new TextDecoder().decode(entries[0]?.data)).toBe("hello");
	});

	it("produces the same bytes for the same input", async () => {
		const files = {
			[`${STAGE}/@scope/a.tgz`]: "a",
			[`${STAGE}/b.tgz`]: "b",
		};

		const first = await pack(files);
		const second = await pack(files);

		expect(first.archive).toEqual(second.archive);
	});

	it("does not depend on the order the filesystem listed the tree", async () => {
		const forwards = await pack({ [`${STAGE}/a.tgz`]: "a", [`${STAGE}/b.tgz`]: "b" });
		const backwards = await pack({ [`${STAGE}/b.tgz`]: "b", [`${STAGE}/a.tgz`]: "a" });

		expect(forwards.archive).toEqual(backwards.archive);
	});

	it("reports where it wrote and how big it is", async () => {
		const { result, archive } = await pack({ [`${STAGE}/a.tgz`]: "a" });

		expect(result.path).toBe(OUT);
		expect(result.bytes).toBe(archive.byteLength);
	});
});
