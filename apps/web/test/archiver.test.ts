/**
 * The browser packing layer, against the failure that has already happened once.
 *
 * A tar writer once read a leading `@` in its file list as "splice in that other
 * archive", so `@esbuild` silently became `esbuild` — the unscoped package
 * sitting right next to it — and scoped tarballs went missing from bundles that
 * reported success. Nobody would find out until an install failed behind a
 * firewall. `streamTar` walks the tree itself rather than handing a writer a
 * list, but a layer is held to the test rather than argued to be safe: pack a
 * scoped tree, read it back, and check the names came back.
 *
 * The rest is reproducibility, which is the other thing a bundle is judged on
 * — a security team diffing two builds of the same input needs them to be the
 * same bytes.
 */
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { isPlatformError } from "effect/PlatformError";
import * as Stream from "effect/Stream";
import { InMemoryFs } from "just-bash/browser";
import { describe, expect, it } from "vitest";

import { Archiver } from "@packall/core";
import { readTar } from "../src/features/runner/shell/tar";
import { layerArchiver } from "../src/lib/browser/archiver";
import { layerFileSystem } from "../src/lib/browser/file-system";

const STAGE = "/stage";
const OUT = "/bundle.tgz";
/** What `stat` says of every path in the interruption test: a file too big to read whole, so it streams. */
const LARGE_FILE: FileSystem.File.Info = {
	type: "File",
	mtime: Option.none(),
	atime: Option.none(),
	birthtime: Option.none(),
	dev: 0n,
	ino: Option.none(),
	mode: 0o644,
	nlink: Option.none(),
	uid: Option.none(),
	gid: Option.none(),
	rdev: Option.none(),
	size: ByteSize.mebibytes(2),
	blksize: Option.none(),
	blocks: Option.none(),
};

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
const namesIn = async (archive: Uint8Array): Promise<ReadonlyArray<string>> =>
	(await readTar(archive)).map((entry) => entry.path);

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

		const entries = await readTar(archive);

		expect(new TextDecoder().decode(entries[0]?.bytes)).toBe("hello");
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

	// The tar reaches `CompressionStream` through a web stream, and the failure
	// that stopped it has to come out the other side as itself.
	it("fails with the filesystem's error for an entry that is not there", async () => {
		const error = await Effect.runPromise(
			Effect.gen(function* () {
				const archiver = yield* Archiver;
				return yield* archiver.create({ cwd: STAGE, entries: ["missing"], outPath: OUT });
			}).pipe(
				Effect.provide(
					Layer.mergeAll(layerArchiver, layerFileSystem(new InMemoryFs(), { cwd: "/" })),
				),
				Effect.flip,
			),
		);

		expect(isPlatformError(error)).toBe(true);
	});

	// The tar is read behind a web stream, and interrupting the archive has to
	// reach it: a cancelled run must not go on reading the staging tree.
	it("stops reading the tree when the archive is interrupted", async () => {
		const log: Array<string> = [];
		let markStarted: (() => void) | undefined;
		const started = new Promise<void>((resolve) => {
			markStarted = resolve;
		});
		const fileSystem = FileSystem.makeNoop({
			stat: () => Effect.succeed(LARGE_FILE),
			// `a` never finishes; `b` should never be opened.
			stream: (path) =>
				path.endsWith("/a")
					? Stream.never.pipe(
							Stream.onStart(Effect.sync(() => markStarted?.())),
							Stream.ensuring(Effect.sync(() => log.push("closed a"))),
						)
					: Stream.fromEffect(Effect.sync(() => log.push(`opened ${path}`))).pipe(
							Stream.map(() => new Uint8Array(1)),
						),
		});

		const fiber = Effect.runFork(
			Effect.gen(function* () {
				const archiver = yield* Archiver;
				return yield* archiver.create({ cwd: STAGE, entries: ["a", "b"], outPath: OUT });
			}).pipe(
				Effect.provide(layerArchiver),
				Effect.provideService(FileSystem.FileSystem, fileSystem),
			),
		);
		await started;
		await Effect.runPromise(Fiber.interrupt(fiber));
		// Give a reader that outlived the interruption the chance to open `b`.
		await new Promise((resolve) => setTimeout(resolve, 50));

		expect(log).toEqual(["closed a"]);
	});

	it("reports where it wrote and how big it is", async () => {
		const { result, archive } = await pack({ [`${STAGE}/a.tgz`]: "a" });

		expect(result.path).toBe(OUT);
		expect(result.bytes).toBe(archive.byteLength);
	});
});
