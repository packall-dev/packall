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

const createArchive = (
	options: CreateArchiveOptions,
): Effect.Effect<ArchiveResult, ArchiveError | PlatformError, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const tar = yield* Stream.toReadableStreamEffect(streamTar(options));
		const gzip = Duplex.toWeb(createGzip({ level: options.gzipLevel }));

		yield* Stream.fromReadableStream({
			evaluate: () => tar.pipeThrough(gzip),
			// A failure inside the tar reaches here as the error the stream was
			// failed with, so the typed one is kept.
			onError: (cause) =>
				cause instanceof ArchiveError || isPlatformError(cause)
					? cause
					: new ArchiveError(options.outPath, describe(cause), { cause }),
		}).pipe(Stream.run(fs.sink(options.outPath)));

		const info = yield* fs.stat(options.outPath);

		return { path: options.outPath, bytes: Number(info.size) };
	});

/** The Node packing backend: {@link streamTar}, gzipped with zlib at `gzipLevel`. */
export const layerArchiver: Layer.Layer<Archiver> = Layer.succeed(Archiver)({
	create: createArchive,
});

const describe = (cause: unknown): string =>
	cause instanceof Error ? cause.message : String(cause);
