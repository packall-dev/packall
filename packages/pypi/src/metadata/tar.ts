import * as Effect from "effect/Effect";

import type { ZipEntry } from "./zip.js";
import { MAX_ENTRY_BYTES, NO_SUCH_ENTRY } from "./zip.js";

export const INFLATE_FAILURE = "the archive does not inflate";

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
						catch: () => INFLATE_FAILURE,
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

const bodyOf = (pieces: Pieces, size: number): Effect.Effect<ZipEntry, string> =>
	Effect.map(pieces.take(size), (body) =>
		body === undefined ? TRUNCATED : { _tag: "Found", bytes: body },
	);

const matchingUnfound = (
	header: Extract<Header, { readonly _tag: "Entry" }>,
	matchers: ReadonlyArray<(name: string) => boolean>,
	found: ReadonlyArray<ZipEntry | undefined>,
): ReadonlyArray<number> => {
	if (!FILE_TYPES.has(header.type)) return [];
	const indices: Array<number> = [];
	for (const [index, matches] of matchers.entries()) {
		if (found[index] === undefined && matches(header.name)) indices.push(index);
	}
	return indices;
};

type ScanState = {
	readonly found: Array<ZipEntry | undefined>;
	readonly tooLarge: Set<number>;
	remaining: number;
};

const consumeEntry = (
	pieces: Pieces,
	header: Extract<Header, { readonly _tag: "Entry" }>,
	matchers: ReadonlyArray<(name: string) => boolean>,
	state: ScanState,
): Effect.Effect<ZipEntry | undefined, string> =>
	Effect.gen(function* () {
		const matched = matchingUnfound(header, matchers, state.found);
		if (matched.length === 0 || header.size > MAX_ENTRY_BYTES) {
			for (const index of matched) state.tooLarge.add(index);
			return (yield* pieces.skip(padded(header.size))) ? undefined : TRUNCATED;
		}
		const body = yield* bodyOf(pieces, header.size);
		if (body._tag === "Unreadable") return body;
		for (const index of matched) {
			state.found[index] = body;
			state.remaining -= 1;
		}
		const pad = state.remaining > 0 ? padded(header.size) - header.size : 0;
		return pad === 0 || (yield* pieces.skip(pad)) ? undefined : TRUNCATED;
	});

/**
 * The first regular file matching each predicate in `matchers`, passing over
 * every entry before it in a single scan and stopping once all are found.
 */
const findEntries = (
	pieces: Pieces,
	matchers: ReadonlyArray<(name: string) => boolean>,
): Effect.Effect<ReadonlyArray<ZipEntry>, string> => {
	const state: ScanState = {
		found: matchers.map(() => undefined),
		tooLarge: new Set<number>(),
		remaining: matchers.length,
	};

	const finish = (fallback: (index: number) => ZipEntry): ReadonlyArray<ZipEntry> =>
		state.found.map((entry, index) => entry ?? fallback(index));

	const scan = Effect.gen(function* () {
		while (state.remaining > 0) {
			const header: Header = yield* nextHeader(pieces);
			if (header._tag === "End") {
				return finish((index) =>
					unreadable(
						state.tooLarge.has(index)
							? "the entry is too large to read"
							: NO_SUCH_ENTRY,
					),
				);
			}
			if (header._tag === "Unreadable") return finish(() => header);
			const stop = yield* consumeEntry(pieces, header, matchers, state);
			if (stop !== undefined) return finish(() => stop);
		}
		return finish(() => unreadable(NO_SUCH_ENTRY));
	});

	return scan.pipe(
		Effect.catch((error) =>
			state.remaining === matchers.length
				? Effect.fail(error)
				: Effect.succeed(finish(() => unreadable(error))),
		),
	);
};

/**
 * Reads the first regular file matching each predicate in `matchers` from
 * `stream` in a single pass, stopping as soon as every predicate has matched
 * or the archive's end marker is reached.
 */
export const readTarEntries = (
	stream: ReadableStream<Uint8Array>,
	matchers: ReadonlyArray<(name: string) => boolean>,
): Effect.Effect<ReadonlyArray<ZipEntry>, string> =>
	Effect.acquireUseRelease(
		Effect.sync(() => stream.getReader()),
		(reader) => findEntries(piecesOf(reader), matchers),
		(reader) => Effect.promise(() => reader.cancel().catch(() => undefined)),
	);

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
	Effect.map(readTarEntries(stream, [matches]), ([entry]) => entry ?? unreadable(NO_SUCH_ENTRY));
