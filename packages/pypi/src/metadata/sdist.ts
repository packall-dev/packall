import * as Effect from "effect/Effect";

import { readTarEntries } from "./tar.js";
import type { ZipEntry } from "./zip.js";
import { NO_SUCH_ENTRY, readZipEntry } from "./zip.js";

/** `PKG-INFO` at the top of an sdist: in the one directory every file sits in. */
const PKG_INFO_RE = /^(?:\.\/)?[^/]+\/PKG-INFO$/;

/** `pyproject.toml` at the top of an sdist, beside its `PKG-INFO`. */
const PYPROJECT_RE = /^(?:\.\/)?[^/]+\/pyproject\.toml$/;

const MISSING: ZipEntry = { _tag: "Unreadable", reason: NO_SUCH_ENTRY };

/** Finds the first entry matching each predicate in a gzipped tar in one pass. */
const fromTarGz = (
	bytes: Uint8Array<ArrayBuffer>,
	matchers: ReadonlyArray<(name: string) => boolean>,
): Effect.Effect<ReadonlyArray<ZipEntry>> =>
	readTarEntries(
		new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
		matchers,
	);

/**
 * Finds the first entry matching each predicate in an sdist already
 * downloaded, from its file name's extension: a `.tar.gz` or a `.zip`. Any
 * other format is `Unreadable`.
 */
const readSdistEntries = (
	filename: string,
	bytes: Uint8Array<ArrayBuffer>,
	matchers: ReadonlyArray<(name: string) => boolean>,
): Effect.Effect<ReadonlyArray<ZipEntry>> => {
	const lower = filename.toLowerCase();
	if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) return fromTarGz(bytes, matchers);
	if (lower.endsWith(".zip")) {
		const read = () => Effect.succeed({ offset: 0, bytes });
		return Effect.forEach(matchers, (matches) => readZipEntry(read, matches));
	}
	const extension = /\.(?:tar\.)?[^.]+$/.exec(lower)?.[0] ?? filename;
	const entry: ZipEntry = { _tag: "Unreadable", reason: `no reader for ${extension} archives` };
	return Effect.succeed(matchers.map(() => entry));
};

/** A gzipped tar needs only one inflate stream for both files. */
export const readSdistMetadata = (
	filename: string,
	bytes: Uint8Array<ArrayBuffer>,
): Effect.Effect<{ readonly pkgInfo: ZipEntry; readonly pyproject: ZipEntry }> =>
	Effect.map(
		readSdistEntries(filename, bytes, [
			(name) => PKG_INFO_RE.test(name),
			(name) => PYPROJECT_RE.test(name),
		]),
		([pkgInfo = MISSING, pyproject = MISSING]) => ({ pkgInfo, pyproject }),
	);

/** Finds `PKG-INFO` in an sdist already downloaded. */
export const readPkgInfo = (
	filename: string,
	bytes: Uint8Array<ArrayBuffer>,
): Effect.Effect<ZipEntry> =>
	Effect.map(
		readSdistEntries(filename, bytes, [(name) => PKG_INFO_RE.test(name)]),
		([entry = MISSING]) => entry,
	);

/** Finds the `pyproject.toml` at the top of an sdist already downloaded. */
export const readPyproject = (
	filename: string,
	bytes: Uint8Array<ArrayBuffer>,
): Effect.Effect<ZipEntry> =>
	Effect.map(
		readSdistEntries(filename, bytes, [(name) => PYPROJECT_RE.test(name)]),
		([entry = MISSING]) => entry,
	);
