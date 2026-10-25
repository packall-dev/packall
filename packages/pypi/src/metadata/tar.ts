import * as Effect from "effect/Effect";

import type { ZipEntry } from "./zip.js";
import { MAX_ENTRY_BYTES } from "./zip.js";

const BLOCK = 512;

/** The largest GNU long name or PAX header kept, which says what the entry after it is. */
const MAX_NAME_RECORD = 64 * 1024;

/** Entry types that hold a regular file: `0`, the old `\0`, and `7`. */
const FILE_TYPES = new Set(["0", "\0", "7"]);

const decoder = new TextDecoder();

/** A NUL-terminated field of a header. */
const field = (block: Uint8Array, start: number, length: number): string =>
	decoder.decode(block.subarray(start, start + length)).replace(/\0[\s\S]*$/, "");

/** The size a header gives, or `undefined` where it is not octal, as only an entry past 8 GiB is. */
const sizeOf = (header: Uint8Array): number | undefined => {
	const octal = field(header, 124, 12).trim();
	return /^[0-7]*$/.test(octal) ? Number.parseInt(octal || "0", 8) : undefined;
};

/** The name a header gives, with its ustar prefix. */
const nameOf = (header: Uint8Array): string => {
	const name = field(header, 0, 100);
	const prefix = field(header, 257, 6) === "ustar" ? field(header, 345, 155) : "";
	return prefix === "" ? name : `${prefix}/${name}`;
};

/** What the records before an entry say of it, over what its own header says. */
type Overrides = { readonly name?: string; readonly size?: number };

/**
 * `overrides`, with the name a GNU `L` record gives, or the `path` and `size`
 * a PAX `x` record sets, the last of several.
 */
const overridden = (overrides: Overrides, type: string, record: Uint8Array): Overrides => {
	if (type === "L") return { ...overrides, name: field(record, 0, record.length) };
	let { name, size } = overrides;
	for (const line of decoder.decode(record).split("\n")) {
		const [, key, value = ""] = /^\d+ (path|size)=(.*)$/s.exec(line) ?? [];
		if (key === "path") name = value;
		if (key === "size" && /^\d+$/.test(value)) size = Number(value);
	}
	return { name, size };
};

/** The length of a body of `size` bytes with its padding to a whole block. */
const padded = (size: number): number => Math.ceil(size / BLOCK) * BLOCK;

/** Reads a stream in pieces of the length asked for, failing where the stream does. */
const piecesOf = (reader: ReadableStreamDefaultReader<Uint8Array>) => {
	let pending: Uint8Array = new Uint8Array(0);
	/** Hands the next `length` bytes to `use` as they arrive. False where the stream ends first. */
	const advance = (length: number, use: (piece: Uint8Array) => void) =>
		Effect.gen(function* () {
			for (let left = length; left > 0;) {
				if (pending.length === 0) {
					const next = yield* Effect.tryPromise({
						try: () => reader.read(),
						catch: () => "the archive does not inflate",
					});
					if (next.done) return false;
					pending = next.value;
					continue;
				}
				const piece = pending.subarray(0, left);
				pending = pending.subarray(piece.length);
				left -= piece.length;
				use(piece);
			}
			return true;
		});
	return {
		/** The next `length` bytes, or `undefined` where the stream ends first. */
		take: (length: number) => {
			const bytes = new Uint8Array(length);
			let at = 0;
			return Effect.map(
				advance(length, (piece) => {
					bytes.set(piece, at);
					at += piece.length;
				}),
				(whole) => (whole ? bytes : undefined),
			);
		},
		/** Passes over the next `length` bytes, keeping none. False where the stream ends first. */
		skip: (length: number) => advance(length, () => {}),
	};
};

type Pieces = ReturnType<typeof piecesOf>;

/** One entry's header, with what any GNU or PAX record before it says, or where the archive stops. */
type Header =
	| {
			readonly _tag: "Entry";
			readonly name: string;
			readonly type: string;
			readonly size: number;
	  }
	| { readonly _tag: "End" }
	| { readonly _tag: "Unreadable"; readonly reason: string };

const unreadable = (reason: string) => ({ _tag: "Unreadable", reason }) as const;

const TRUNCATED = unreadable("the archive ends inside an entry");

const NO_SIZE = unreadable("a tar header gives no size it can read");

/** An entry's header of `type`, with what `overrides` says of it. */
const entryOf = (block: Uint8Array, type: string, overrides: Overrides): Header => {
	const size = overrides.size ?? sizeOf(block);
	return size === undefined
		? NO_SIZE
		: { _tag: "Entry", name: overrides.name ?? nameOf(block), type, size };
};

/**
 * What one header block says: an entry, with what `overrides` says of it, the
 * end of the archive, or a GNU `L` or PAX `x` record of `size` bytes that
 * says what the entry after it is. An all-zero block, or the end of the
 * stream, ends the archive.
 */
const readHeader = (
	block: Uint8Array | undefined,
	overrides: Overrides,
): Header | { readonly _tag: "Record"; readonly type: string; readonly size: number } => {
	if (block === undefined || block.every((byte) => byte === 0)) return { _tag: "End" };
	const type = String.fromCodePoint(block[156] ?? 0);
	if (type !== "L" && type !== "x") return entryOf(block, type, overrides);
	const size = sizeOf(block);
	if (size === undefined) return NO_SIZE;
	return size > MAX_NAME_RECORD
		? unreadable("a tar name record is too large to read")
		: { _tag: "Record", type, size };
};

/** The next entry's header, read through the records that say what it is. */
const nextHeader = (pieces: Pieces) =>
	Effect.gen(function* () {
		let overrides: Overrides = {};
		while (true) {
			const header = readHeader(yield* pieces.take(BLOCK), overrides);
			if (header._tag !== "Record") return header;
			const record = yield* pieces.take(padded(header.size));
			if (record === undefined) return TRUNCATED;
			overrides = overridden(overrides, header.type, record.subarray(0, header.size));
		}
	});

/** The body of an entry of `size` bytes, read whole. */
const bodyOf = (pieces: Pieces, size: number): Effect.Effect<ZipEntry, string> =>
	Effect.map(pieces.take(size), (body) =>
		body === undefined ? TRUNCATED : { _tag: "Found", bytes: body },
	);

/** The first regular file whose name `matches`, passing over every entry before it. */
const findEntry = (pieces: Pieces, matches: (name: string) => boolean) =>
	Effect.gen(function* () {
		let tooLarge = false;
		while (true) {
			const header: Header = yield* nextHeader(pieces);
			if (header._tag === "End") {
				return unreadable(
					tooLarge ? "the entry is too large to read" : "it holds no such entry",
				);
			}
			if (header._tag === "Unreadable") return header;
			const wanted = FILE_TYPES.has(header.type) && matches(header.name);
			if (wanted && header.size <= MAX_ENTRY_BYTES) return yield* bodyOf(pieces, header.size);
			tooLarge ||= wanted;
			if (!(yield* pieces.skip(padded(header.size)))) return TRUNCATED;
		}
	});

/**
 * Reads the first regular file of a tar archive whose name `matches`, from
 * `stream` header by header. Only that file's body is kept, and only up to
 * `MAX_ENTRY_BYTES`: every other body is passed over as it arrives. Reading
 * stops at the archive's end marker, and the stream is cancelled there, so
 * nothing after the marker is inflated or held. Fails, with why, where the
 * stream does.
 */
export const readTarEntry = (
	stream: ReadableStream<Uint8Array>,
	matches: (name: string) => boolean,
): Effect.Effect<ZipEntry, string> =>
	Effect.acquireUseRelease(
		Effect.sync(() => stream.getReader()),
		(reader) => findEntry(piecesOf(reader), matches),
		(reader) => Effect.promise(() => reader.cancel().catch(() => undefined)),
	);
