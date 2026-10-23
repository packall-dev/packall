import * as Effect from "effect/Effect";
import { unpackTar } from "modern-tar";

import type { ZipEntry } from "./zip.js";
import { readZipEntry } from "./zip.js";

/** `PKG-INFO` at the top of an sdist: in the one directory every file sits in. */
const PKG_INFO_RE = /^(?:\.\/)?[^/]+\/PKG-INFO$/;

/** Finds `PKG-INFO` in a gzipped tar, inflating it as a stream and keeping that entry alone. */
const fromTarGz = (bytes: Uint8Array<ArrayBuffer>): Effect.Effect<ZipEntry> =>
	Effect.tryPromise({
		try: () =>
			unpackTar(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")), {
				filter: (header) => PKG_INFO_RE.test(header.name),
			}),
		catch: () => "it is not a readable .tar.gz",
	}).pipe(
		Effect.map(([entry]): ZipEntry => {
			const data = entry?.data;
			return data === undefined
				? { _tag: "Unreadable", reason: "it holds no PKG-INFO" }
				: { _tag: "Found", bytes: data };
		}),
		Effect.catch((reason) => Effect.succeed<ZipEntry>({ _tag: "Unreadable", reason })),
	);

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
