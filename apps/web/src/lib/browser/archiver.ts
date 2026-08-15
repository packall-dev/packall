/**
 * The browser `Archiver`, backed by `modern-tar` and `CompressionStream`.
 *
 * The Node layer hands paths to `node-tar`, which opens them with Node's own
 * `fs` — the one place in the engine that reaches past the injected
 * filesystem, and the reason `Archiver` is a service at all. This one reads
 * every entry through `FileSystem`, so it packs whatever tree the terminal has
 * rather than whatever happens to be on a disk.
 *
 * **The entries are top-level names, not files.** `topLevelEntries` hands over
 * the contents of the staging directory — `@babel`, `ms`, `packall.json` — and
 * `node-tar` walks the directories among them. Nothing does that here unless
 * this does, and the symptom of not doing it is `EISDIR` from the first scoped
 * package, which is a confusing way to find out that tar is a format and not a
 * filesystem operation.
 *
 * Two properties the Node layer gets from `portable: true` are reproduced by
 * hand, because they are the ones a bundle is judged on:
 *
 * - **Entries are sorted** at every level, so the same input produces the same
 *   archive whatever order the filesystem walked it in.
 * - **uid, gid, mtime and mode are fixed**, so nothing about the machine that
 *   produced the archive leaks into it and two runs a week apart are identical.
 *
 * What is *not* claimed is byte-identity with the Node layer. Both are correct
 * tar and both are reproducible against themselves; the gzip container is
 * produced by two different implementations, so the compressed bytes differ.
 * Saying otherwise would invite somebody to diff a bundle built here against
 * one built on their laptop and conclude that one of them is broken.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type { PlatformError } from "effect/PlatformError";
import { packTar } from "modern-tar";

import type { ArchiveResult, CreateArchiveOptions } from "@packall/core";
import { ArchiveError, Archiver } from "@packall/core";

/**
 * The epoch, which is what `portable` normalises timestamps to.
 *
 * A tar's mtime is metadata about the machine that packed it, not about the
 * package inside — and a bundle whose checksum changes every time it is built
 * cannot be checked against the one somebody else built.
 */
const FIXED_MTIME = new Date(0);

const FILE_MODE = 0o644;
const DIRECTORY_MODE = 0o755;

/** Only the fields this writer sets, so a change to `modern-tar` is a type error. */
type Header = {
	readonly name: string;
	readonly size: number;
	readonly type: "file" | "directory";
	readonly mode: number;
	readonly mtime: Date;
	readonly uid: number;
	readonly gid: number;
	readonly uname: string;
	readonly gname: string;
};

type Packed = {
	readonly header: Header;
	readonly body?: Uint8Array | undefined;
};

const createArchive = (
	options: CreateArchiveOptions,
): Effect.Effect<ArchiveResult, ArchiveError | PlatformError, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fileSystem = yield* FileSystem.FileSystem;

		const collected = yield* Effect.forEach(options.entries.toSorted(), (entry) =>
			walk(fileSystem, options.cwd, entry),
		);

		const bytes = yield* Effect.tryPromise({
			try: () => gzip(packTar(collected.flat())),
			catch: (cause) => new ArchiveError(options.outPath, describe(cause), { cause }),
		});

		yield* fileSystem.writeFile(options.outPath, bytes);

		return { path: options.outPath, bytes: bytes.byteLength };
	});

/** The browser packing backend. */
export const layerArchiver: Layer.Layer<Archiver> = Layer.succeed(Archiver)({
	create: createArchive,
});

/**
 * One entry, and everything under it if it is a directory.
 *
 * Directory entries are emitted as well as their contents, which is what
 * `node-tar` does and what an extractor needs in order to recreate an empty
 * directory. Sorted at each level rather than only at the top, because
 * "reproducible" has to hold all the way down.
 */
const walk = (
	fileSystem: FileSystem.FileSystem,
	cwd: string,
	entry: string,
): Effect.Effect<ReadonlyArray<Packed>, PlatformError> =>
	Effect.gen(function* () {
		const path = `${cwd}/${entry}`;
		const info = yield* fileSystem.stat(path);

		if (info.type !== "Directory") {
			const body = yield* fileSystem.readFile(path);

			return [{ header: header(entry, "file", body.byteLength), body }];
		}

		const names = yield* fileSystem.readDirectory(path);
		const children = yield* Effect.forEach(names.toSorted(), (name) =>
			walk(fileSystem, cwd, `${entry}/${name}`),
		);

		return [{ header: header(`${entry}/`, "directory", 0) }, ...children.flat()];
	});

const header = (name: string, type: "file" | "directory", size: number): Header => ({
	name,
	size,
	type,
	mode: type === "directory" ? DIRECTORY_MODE : FILE_MODE,
	mtime: FIXED_MTIME,
	uid: 0,
	gid: 0,
	uname: "",
	gname: "",
});

/**
 * `CompressionStream` is the only gzip a page has, and it takes no level — so
 * `--gzip-level` is accepted and has no effect here. Reporting that on every
 * archive would be noise; it is stated once, in the docs.
 */
const gzip = async (tar: Promise<Uint8Array<ArrayBuffer>>): Promise<Uint8Array> => {
	const stream = new Blob([await tar]).stream().pipeThrough(new CompressionStream("gzip"));
	const compressed = await new Response(stream).arrayBuffer();

	return new Uint8Array(compressed);
};

const describe = (cause: unknown): string =>
	cause instanceof Error ? cause.message : String(cause);
