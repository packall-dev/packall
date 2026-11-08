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
 * The first two bytes of a gzip stream.
 *
 * Read rather than inferred from the name, because `-z` is a claim about the
 * file and the file is right there. GNU tar has detected this for years and
 * people have stopped passing the flag; a `tar -tf bundle.tgz` that failed on a
 * gzipped archive would be technically defensible and wrong.
 */
const GZIP_MAGIC = [0x1f, 0x8b];

const isGzip = (bytes: Uint8Array): boolean =>
	bytes.length >= 2 && GZIP_MAGIC.every((byte, at) => bytes.at(at) === byte);

/** Every entry of a tarball, gzipped or not. */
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
						// A trailing separator is how tar writes a directory too, and some
						// writers rely on that alone rather than on the type byte.
						isDirectory: header.type === "Directory" || header.path.endsWith("/"),
					};
				}),
			),
			Stream.runCollect,
			// A file of prose fails on its first header, so `tar -tf notes.txt` says
			// what it is rather than how the first block failed to parse.
			Effect.mapError((error) =>
				read === 0 ? new Error("This does not look like a tar archive") : error,
			),
		),
	);
};

/**
 * A tar of `entries`, gzipped when `isCompressed`. Every entry has `Tar.file`'s
 * fixed metadata, as `layerArchiver`'s do: mode 0644, uid and gid 0, and an
 * mtime at the epoch.
 *
 * A tar's mtime is metadata about the machine that packed it rather than about
 * anything inside, so a bundle whose bytes change every time it is built cannot
 * be checked against the one somebody else built. That argument does not stop
 * applying because a person typed the command instead of the tool.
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
	// `BlobPart` wants `ArrayBufferView<ArrayBuffer>`, and a bare `Uint8Array` is
	// backed by `ArrayBufferLike`, which admits `SharedArrayBuffer`. Nothing here
	// can produce one — these bytes come from file reads and `fetch` — but typing
	// the parameter narrowly pushes the same requirement onto `readTar`'s exported
	// signature and every caller above it. The cast stops here instead.
	// oxlint-disable-next-line typescript/consistent-type-assertions
	const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(transform);

	return new Uint8Array(await new Response(stream).arrayBuffer());
};
