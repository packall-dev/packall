import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type { PlatformError } from "effect/PlatformError";
import { isPlatformError } from "effect/PlatformError";
import * as Stream from "effect/Stream";

import type { ArchiveResult, CreateArchiveOptions } from "@packall/core";
import { ArchiveError, Archiver, streamTar } from "@packall/core";

const createArchive = (
	options: CreateArchiveOptions,
): Effect.Effect<ArchiveResult, ArchiveError | PlatformError, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fileSystem = yield* FileSystem.FileSystem;
		const tar = yield* Stream.toReadableStreamEffect(streamTar(options));

		// Read as a stream rather than awaited, so interrupting the archive cancels
		// the gzip and the tar behind it.
		const bytes = yield* Stream.fromReadableStream({
			evaluate: () => gzip(tar),
			// A failure inside the tar reaches here as the error the stream was
			// failed with, so the typed one is kept.
			onError: (cause) =>
				cause instanceof ArchiveError || isPlatformError(cause)
					? cause
					: new ArchiveError(options.outPath, describe(cause), { cause }),
		}).pipe(Stream.mkUint8Array);

		yield* fileSystem.writeFile(options.outPath, bytes);

		return { path: options.outPath, bytes: bytes.byteLength };
	});

/** The browser packing backend: `streamTar`, gzipped with `CompressionStream`. */
export const layerArchiver: Layer.Layer<Archiver> = Layer.succeed(Archiver)({
	create: createArchive,
});

/**
 * `CompressionStream` is the only gzip a page has, and it takes no level — so
 * `gzipLevel` is accepted and has no effect here.
 *
 * It is also why an archive from this layer is not byte-identical to one from
 * the Node layer. The tar inside is the same, but two gzip implementations
 * produce different compressed bytes.
 */
const gzip = (tar: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> => {
	// `CompressionStream` takes `ArrayBufferView<ArrayBuffer>`, and the tar's
	// chunks are typed `ArrayBufferLike`, which admits `SharedArrayBuffer`. None
	// can be one: they come from the encoder's own buffers and from file reads,
	// and the page is not cross-origin isolated. Without the cast `pipeThrough`
	// rejects the stream.
	// oxlint-disable-next-line typescript/consistent-type-assertions
	const bytes = tar as ReadableStream<Uint8Array<ArrayBuffer>>;
	return bytes.pipeThrough(new CompressionStream("gzip"));
};

const describe = (cause: unknown): string =>
	cause instanceof Error ? cause.message : String(cause);
