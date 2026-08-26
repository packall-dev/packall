/**
 * Tarballs, which are the thing this whole tool produces.
 *
 * `zip.ts` is beside this file and is a different format for a different job:
 * it writes the archive `download --zip` hands to the browser, and it only
 * writes. A `.tgz` is a tar — one uncompressed stream of files — with gzip
 * wrapped around the whole of it, and it is what every run leaves behind.
 *
 * **`just-bash` ships a `tar` and it cannot run here.** Unlike its compression
 * commands, which this terminal leaves out of its allow-list because they are
 * built on `node:zlib`, `tar` refuses itself: *command not available in browser
 * environments*. So a bundle written by a run in this page could be downloaded
 * and could not be looked at, in the page that wrote it.
 *
 * Nothing new is implemented here. `modern-tar` already packs the archives —
 * `lib/browser/archiver.ts` is the browser `Archiver` and this is the same
 * dependency — and gzip is `CompressionStream`, which a tab has had for years.
 * Both halves were already in the bundle this page ships.
 */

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
	const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(transform);

	return new Uint8Array(await new Response(stream).arrayBuffer());
};
