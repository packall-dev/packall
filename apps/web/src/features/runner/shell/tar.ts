import { packTar, unpackTar } from "modern-tar";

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

export const isGzip = (bytes: Uint8Array): boolean =>
	bytes.length >= 2 && GZIP_MAGIC.every((byte, at) => bytes.at(at) === byte);

/** Every entry of a tarball, gzipped or not. */
export const readTar = async (bytes: Uint8Array): Promise<ReadonlyArray<TarEntry>> => {
	const tar = isGzip(bytes) ? await gunzip(bytes) : bytes;
	const entries = await unpackTar(tar);

	// **A tar reader does not fail on something that is not a tar.** It reads
	// headers until it finds none, and a file of prose has none from the start
	// — so `unpackTar` hands back an empty list rather than throwing, and
	// `tar -tf notes.txt` printed nothing and exited zero. That is a lie in the
	// one direction that matters, so the empty case is checked here: a real
	// archive with nothing in it is a run of zero bytes and nothing else, which
	// is exactly what an end-of-archive marker is.
	if (entries.length === 0 && tar.some((byte) => byte !== 0)) {
		throw new Error("This does not look like a tar archive");
	}

	return entries.map((entry) => ({
		path: entry.header.name,
		bytes: entry.data ?? new Uint8Array(),
		// A trailing separator is how tar writes a directory too, and some
		// writers rely on that alone rather than on the type byte.
		isDirectory: entry.header.type === "directory" || entry.header.name.endsWith("/"),
	}));
};

/**
 * The epoch, and fixed ownership, exactly as `layerArchiver` uses.
 *
 * A tar's mtime is metadata about the machine that packed it rather than about
 * anything inside, so a bundle whose bytes change every time it is built cannot
 * be checked against the one somebody else built. That argument does not stop
 * applying because a person typed the command instead of the tool.
 */
const FIXED_MTIME = new Date(0);
const FILE_MODE = 0o644;

export const createTar = async (
	entries: ReadonlyArray<{ path: string; bytes: Uint8Array }>,
	isCompressed: boolean,
): Promise<Uint8Array> => {
	const tar = await packTar(
		entries.map((entry) => ({
			header: {
				gid: 0,
				gname: "",
				mode: FILE_MODE,
				mtime: FIXED_MTIME,
				name: entry.path,
				size: entry.bytes.length,
				type: "file" as const,
				uid: 0,
				uname: "",
			},
			body: entry.bytes,
		})),
	);

	return isCompressed ? gzip(tar) : tar;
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
