import { Duplex } from "node:stream";
import { createGzip } from "node:zlib";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type { PlatformError } from "effect/PlatformError";
import { isPlatformError } from "effect/PlatformError";
import * as Stream from "effect/Stream";

import type { ArchiveResult, CreateArchiveOptions } from "../archive.js";
import { Archiver, streamTar } from "../archive.js";
import { ArchiveError } from "../errors.js";

/** Where a gzip header names the operating system that wrote it. */
const OS_BYTE = 9;

/** "Unknown", which keeps the archive the same whichever system packed it. */
const UNKNOWN_OS = 255;

/**
 * `gzip` with its header's OS byte set to {@link UNKNOWN_OS}. zlib writes the
 * system it was built for there, so the same tree packed on Windows and on
 * Linux would differ by that one byte.
 */
const withUnknownOs = <E>(gzip: Stream.Stream<Uint8Array, E>): Stream.Stream<Uint8Array, E> =>
	Stream.suspend(() => {
		let at = 0;
		return Stream.map(gzip, (chunk) => {
			const start = at;
			at += chunk.length;
			if (OS_BYTE < start || OS_BYTE >= at) return chunk;
			const patched = new Uint8Array(chunk);
			patched[OS_BYTE - start] = UNKNOWN_OS;
			return patched;
		});
	});

const createArchive = (
	options: CreateArchiveOptions,
): Effect.Effect<ArchiveResult, ArchiveError | PlatformError, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		// zlib throws here for a level it does not have.
		const gzip = yield* Effect.try({
			try: () => Duplex.toWeb(createGzip({ level: options.gzipLevel })),
			catch: (cause) => new ArchiveError(options.outPath, describe(cause), { cause }),
		});
		const tar = yield* Stream.toReadableStreamEffect(streamTar(options));

		yield* Stream.fromReadableStream({
			evaluate: () => tar.pipeThrough(gzip),
			// A failure inside the tar reaches here as the error the stream was
			// failed with, so the typed one is kept.
			onError: (cause) =>
				cause instanceof ArchiveError || isPlatformError(cause)
					? cause
					: new ArchiveError(options.outPath, describe(cause), { cause }),
		}).pipe(withUnknownOs, Stream.run(fs.sink(options.outPath)));

		const info = yield* fs.stat(options.outPath);

		return { path: options.outPath, bytes: Number(info.size) };
	});

/** The Node packing backend: {@link streamTar}, gzipped with zlib at `gzipLevel`. */
export const layerArchiver: Layer.Layer<Archiver> = Layer.succeed(Archiver)({
	create: createArchive,
});

const describe = (cause: unknown): string =>
	cause instanceof Error ? cause.message : String(cause);
