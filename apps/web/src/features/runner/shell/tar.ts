import * as Effect from "effect/Effect";
import * as Tar from "effect/encoding/Tar";
import * as Stream from "effect/Stream";

export type TarEntry = {
	/** The path as the archive records it, always with forward separators. */
	readonly path: string;
	readonly bytes: Uint8Array;
	readonly isDirectory: boolean;
};

/**
 * The first two bytes of a gzip stream. Read from the file rather than taken from its name or from
 * `-z`, as GNU tar does.
 */
const GZIP_MAGIC = [0x1f, 0x8b];

const isGzip = (bytes: Uint8Array): boolean =>
	bytes.length >= 2 && GZIP_MAGIC.every((byte, at) => bytes.at(at) === byte);

export const readTar = async (bytes: Uint8Array): Promise<ReadonlyArray<TarEntry>> => {
	const tar = isGzip(bytes) ? await gunzip(bytes) : bytes;
	let read = 0;

	return Effect.runPromise(
		Stream.make(tar).pipe(
			Stream.pipeThroughChannel(Tar.decode()),
			// Each body is read before the next entry is pulled, as the decoder requires.
			Stream.mapEffect(({ header, body }) =>
				Effect.map(Stream.runCollect(body), (chunks): TarEntry => {
					read += 1;
					return {
						path: header.path,
						bytes: concat(chunks),
						// Some writers mark a directory with a trailing separator alone.
						isDirectory: header.type === "Directory" || header.path.endsWith("/"),
					};
				}),
			),
			Stream.runCollect,
			// A file that is not a tar fails on its first header, so the error says what the file
			// is.
			Effect.mapError((error) =>
				read === 0 ? new Error("This does not look like a tar archive") : error,
			),
		),
	);
};

/**
 * A tar of `entries`, gzipped when `isCompressed`. Entries take `Tar.file`'s fixed
 * metadata (mode 0644, uid and gid 0, mtime at the epoch), so the same input packs to
 * the same bytes.
 */
export const createTar = async (
	entries: ReadonlyArray<{ path: string; bytes: Uint8Array }>,
	isCompressed: boolean,
): Promise<Uint8Array> => {
	const tar = await Effect.runPromise(
		Stream.fromIterable(entries.map((entry) => Tar.file(entry.path, entry.bytes))).pipe(
			Stream.pipeThroughChannel(Tar.encode()),
			Stream.runCollect,
			Effect.map(concat),
		),
	);

	return isCompressed ? gzip(tar) : tar;
};

const concat = (chunks: ReadonlyArray<Uint8Array>): Uint8Array => {
	const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.length;
	}
	return bytes;
};

const gzip = async (bytes: Uint8Array): Promise<Uint8Array> =>
	through(bytes, new CompressionStream("gzip"));

const gunzip = async (bytes: Uint8Array): Promise<Uint8Array> =>
	through(bytes, new DecompressionStream("gzip"));

const through = async (
	bytes: Uint8Array,
	transform: CompressionStream | DecompressionStream,
): Promise<Uint8Array> => {
	// These bytes come from file reads and `fetch`, so none is backed by a `SharedArrayBuffer`.
	// Without the cast, `BlobPart` pushes that requirement onto `readTar`'s exported signature and
	// its callers.
	// oxlint-disable-next-line typescript/consistent-type-assertions
	const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(transform);

	return new Uint8Array(await new Response(stream).arrayBuffer());
};
