import * as Effect from "effect/Effect";
import { unpackTar } from "modern-tar";

import type { ZipEntry } from "./zip.js";
import { MAX_ENTRY_BYTES, readZipEntry } from "./zip.js";

/** `PKG-INFO` at the top of an sdist: in the one directory every file sits in. */
const PKG_INFO_RE = /^(?:\.\/)?[^/]+\/PKG-INFO$/;

/** Finds `PKG-INFO` in a gzipped tar, inflating it as a stream and keeping that entry alone. */
const fromTarGz = (bytes: Uint8Array<ArrayBuffer>): Effect.Effect<ZipEntry> => {
	let tooLarge = false;
	let kept = false;
	return Effect.tryPromise({
		try: () =>
			unpackTar(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")), {
				// Every entry the filter keeps is held in memory whole, so it keeps
				// one, and checks its size first.
				filter: (header) => {
					if (kept || !PKG_INFO_RE.test(header.name)) return false;
					tooLarge ||= header.size > MAX_ENTRY_BYTES;
					kept = header.size <= MAX_ENTRY_BYTES;
					return kept;
				},
			}),
		catch: () => "it is not a readable .tar.gz",
	}).pipe(
		Effect.map(([entry]): ZipEntry => {
			const data = entry?.data;
			if (data !== undefined) return { _tag: "Found", bytes: data };
			const reason = tooLarge ? "its PKG-INFO is too large to read" : "it holds no PKG-INFO";
			return { _tag: "Unreadable", reason };
		}),
		Effect.catch((reason) => Effect.succeed<ZipEntry>({ _tag: "Unreadable", reason })),
	);
};

/**
 * Finds `PKG-INFO` in an sdist already downloaded, from its file name's
 * extension: a `.tar.gz` or a `.zip`. Any other format is `Unreadable`.
 */
export const readPkgInfo = (
	filename: string,
	bytes: Uint8Array<ArrayBuffer>,
): Effect.Effect<ZipEntry> => {
	const lower = filename.toLowerCase();
	if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) return fromTarGz(bytes);
	if (lower.endsWith(".zip")) {
		return readZipEntry(
			() => Effect.succeed({ offset: 0, bytes }),
			(name) => PKG_INFO_RE.test(name),
		);
	}
	const extension = /\.(?:tar\.)?[^.]+$/.exec(lower)?.[0] ?? filename;
	return Effect.succeed({ _tag: "Unreadable", reason: `no reader for ${extension} archives` });
};
