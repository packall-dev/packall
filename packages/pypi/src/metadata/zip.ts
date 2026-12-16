import * as Effect from "effect/Effect";

import type { BundlerError } from "@packall/core";

/** Part of a file: its bytes, and where the first of them sits in the file. */
export type Slice = { readonly offset: number; readonly bytes: Uint8Array<ArrayBuffer> };

/** Which bytes of a file to fetch: the last `suffix`, or `start` to `end` inclusive. */
export type ByteRange =
	| { readonly _tag: "Suffix"; readonly length: number }
	| { readonly _tag: "Span"; readonly start: number; readonly end: number };

/**
 * Fetches part of one file. An answer may hold more than was asked for, as a
 * server that ignores `Range` sends the whole file, but always holds the
 * range itself, and a suffix always reaches the end of the file.
 */
export type ReadRange<E = BundlerError> = (range: ByteRange) => Effect.Effect<Slice, E>;

export type ZipEntry =
	| { readonly _tag: "Found"; readonly bytes: Uint8Array<ArrayBuffer> }
	| { readonly _tag: "Unreadable"; readonly reason: string };

const END_RECORD_LENGTH = 22;

/** The most the end record and its comment can take. */
const TAIL_LENGTH = END_RECORD_LENGTH + 0xff_ff;

/**
 * How much of the end of a file to ask for first, given the `size` its index
 * reports: no more than the file holds. A `size` too small to hold an end record
 * is not the size of an archive, so it counts as no size at all.
 */
export const tailLengthFor = (size: number | undefined): number =>
	size === undefined || size < END_RECORD_LENGTH ? TAIL_LENGTH : Math.min(TAIL_LENGTH, size);

/** The largest entry an archive reader keeps. A core metadata file is a few kilobytes. */
export const MAX_ENTRY_BYTES = 16 * 1024 * 1024;

const END_OF_CENTRAL_DIRECTORY = 0x06_05_4b_50;
const CENTRAL_FILE_HEADER = 0x02_01_4b_50;
const LOCAL_FILE_HEADER = 0x04_03_4b_50;
const CENTRAL_HEADER_LENGTH = 46;
const LOCAL_HEADER_LENGTH = 30;

const unreadable = (reason: string): ZipEntry => ({ _tag: "Unreadable", reason });

/** Why an archive gives no entry: it holds none of the name asked for. */
export const NO_SUCH_ENTRY = "it holds no such entry";

const view = (bytes: Uint8Array): DataView =>
	new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The bytes at `start` to `end` exclusive, in file offsets, when `slice` holds them all. */
const within = (slice: Slice, start: number, end: number): Uint8Array<ArrayBuffer> | undefined =>
	start >= slice.offset && end <= slice.offset + slice.bytes.length
		? slice.bytes.subarray(start - slice.offset, end - slice.offset)
		: undefined;

/** The bytes at `start` to `end` exclusive, from `slice` when it holds them, and fetched otherwise. */
const bytesAt = <E>(read: ReadRange<E>, slice: Slice, start: number, end: number) =>
	Effect.gen(function* () {
		if (end <= start) return new Uint8Array(0);
		const held = within(slice, start, end);
		if (held !== undefined) return held;
		return within(yield* read({ _tag: "Span", start, end: end - 1 }), start, end);
	});

/** The end record's offset in `tail`, searching back from the end past any comment. */
const endRecordIn = (tail: Uint8Array): number | undefined => {
	const data = view(tail);
	for (let at = tail.length - END_RECORD_LENGTH; at >= 0; at--) {
		if (
			data.getUint32(at, true) === END_OF_CENTRAL_DIRECTORY &&
			data.getUint16(at + 20, true) === tail.length - END_RECORD_LENGTH - at
		) {
			return at;
		}
	}
	return undefined;
};

type CentralEntry = {
	readonly method: number;
	readonly compressedSize: number;
	readonly size: number;
	readonly localOffset: number;
	readonly nameLength: number;
	readonly extraLength: number;
};

/** The first central directory entry whose name `matches`. */
const findEntry = (
	directory: Uint8Array,
	matches: (name: string) => boolean,
): CentralEntry | undefined => {
	const data = view(directory);
	const decoder = new TextDecoder();
	let at = 0;
	while (at + CENTRAL_HEADER_LENGTH <= directory.length) {
		if (data.getUint32(at, true) !== CENTRAL_FILE_HEADER) return undefined;
		const nameLength = data.getUint16(at + 28, true);
		const extraLength = data.getUint16(at + 30, true);
		const commentLength = data.getUint16(at + 32, true);
		const nameStart = at + CENTRAL_HEADER_LENGTH;
		const name = decoder.decode(directory.subarray(nameStart, nameStart + nameLength));
		if (matches(name)) {
			return {
				method: data.getUint16(at + 10, true),
				compressedSize: data.getUint32(at + 20, true),
				size: data.getUint32(at + 24, true),
				localOffset: data.getUint32(at + 42, true),
				nameLength,
				extraLength,
			};
		}
		at = nameStart + nameLength + extraLength + commentLength;
	}
	return undefined;
};

/**
 * Inflates raw deflate data, failing with why past `limit` bytes: an entry's
 * declared size is the archive's word, and the inflated bytes are not.
 */
const inflate = (bytes: Uint8Array<ArrayBuffer>, limit: number) => {
	let length = 0;
	const capped = new TransformStream<Uint8Array, Uint8Array>({
		transform: (chunk, controller) => {
			length += chunk.length;
			if (length > limit) controller.error(new RangeError("too large"));
			else controller.enqueue(chunk);
		},
	});
	return Effect.tryPromise({
		try: async () =>
			new Uint8Array(
				await new Response(
					new Blob([bytes])
						.stream()
						.pipeThrough(new DecompressionStream("deflate-raw"))
						.pipeThrough(capped),
				).arrayBuffer(),
			),
		catch: () =>
			length > limit ? "the entry is too large to read" : "its data does not inflate",
	});
};

/** The central directory an end record at `end` in `tail` points to, or why it cannot be had. */
const directoryOf = <E>(read: ReadRange<E>, tail: Slice, end: number) =>
	Effect.gen(function* () {
		const record = view(tail.bytes);
		const size = record.getUint32(end + 12, true);
		const offset = record.getUint32(end + 16, true);
		if (size === 0xff_ff_ff_ff || offset === 0xff_ff_ff_ff) return "it is a ZIP64 archive";
		return (
			(yield* bytesAt(read, tail, offset, offset + size)) ??
			"its central directory could not be fetched"
		);
	});

const storedBytesOf = <E>(read: ReadRange<E>, tail: Slice, entry: CentralEntry) =>
	Effect.gen(function* () {
		// The local header repeats the name but may carry its own extra field, so
		// its length is known only once it is read. The central one is the guess.
		const guess =
			LOCAL_HEADER_LENGTH + entry.nameLength + entry.extraLength + entry.compressedSize;
		const local = yield* bytesAt(read, tail, entry.localOffset, entry.localOffset + guess);
		if (local === undefined || view(local).getUint32(0, true) !== LOCAL_FILE_HEADER) {
			return "its entry's local header could not be read";
		}
		const start =
			entry.localOffset +
			LOCAL_HEADER_LENGTH +
			view(local).getUint16(26, true) +
			view(local).getUint16(28, true);
		const end = start + entry.compressedSize;
		return (
			within({ offset: entry.localOffset, bytes: local }, start, end) ??
			(yield* bytesAt(read, tail, start, end)) ??
			"its entry could not be fetched"
		);
	});

const decompress = (method: number, data: Uint8Array<ArrayBuffer>): Effect.Effect<ZipEntry> => {
	switch (method) {
		case 0:
			return Effect.succeed({ _tag: "Found", bytes: data });
		case 8:
			return inflate(data, MAX_ENTRY_BYTES).pipe(
				Effect.map((bytes): ZipEntry => ({ _tag: "Found", bytes })),
				Effect.catch((reason) => Effect.succeed(unreadable(reason))),
			);
		default:
			return Effect.succeed(unreadable(`its entry is compressed with method ${method}`));
	}
};

/**
 * Reads the first entry of a ZIP archive whose name `matches`, fetching only
 * what it needs: the end of the file, which holds the central directory in a
 * wheel of ordinary size, then the entry itself when the end does not hold it.
 * Each fetch goes through `read`, and `tailLength` is how much of the end the
 * first one asks for.
 *
 * Reads stored and deflated entries of an archive without ZIP64 records. Any
 * other archive, or one without such an entry, is `Unreadable`, with why.
 */
export const readZipEntry = <E>(
	read: ReadRange<E>,
	matches: (name: string) => boolean,
	tailLength: number = TAIL_LENGTH,
): Effect.Effect<ZipEntry, E> =>
	Effect.gen(function* () {
		const tail = yield* read({ _tag: "Suffix", length: tailLength });
		const end = endRecordIn(tail.bytes);
		if (end === undefined) return unreadable("it is not a ZIP archive");

		const directory = yield* directoryOf(read, tail, end);
		if (typeof directory === "string") return unreadable(directory);
		const entry = findEntry(directory, matches);
		if (entry === undefined) return unreadable(NO_SUCH_ENTRY);
		if (entry.size > MAX_ENTRY_BYTES || entry.compressedSize > MAX_ENTRY_BYTES) {
			return unreadable("the entry is too large to read");
		}

		const data = yield* storedBytesOf(read, tail, entry);
		if (typeof data === "string") return unreadable(data);
		return yield* decompress(entry.method, data);
	});
