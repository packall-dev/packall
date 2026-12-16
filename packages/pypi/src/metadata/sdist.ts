import * as Effect from "effect/Effect";

import { INFLATE_FAILURE, readTarEntries } from "./tar.js";
import type { ZipEntry } from "./zip.js";
import { NO_SUCH_ENTRY, readZipEntry } from "./zip.js";

/** `PKG-INFO` at the top of an sdist: in the one directory every file sits in. */
const PKG_INFO_RE = /^(?:\.\/)?[^/]+\/PKG-INFO$/;

/** `pyproject.toml` at the top of an sdist, beside its `PKG-INFO`. */
const PYPROJECT_RE = /^(?:\.\/)?[^/]+\/pyproject\.toml$/;

const BAD_TAR_GZ: ZipEntry = { _tag: "Unreadable", reason: "it is not a readable .tar.gz" };

const normalizeTarGzEntry = (entry: ZipEntry | undefined): ZipEntry => {
	if (entry === undefined) return { _tag: "Unreadable", reason: NO_SUCH_ENTRY };
	return entry._tag === "Unreadable" && entry.reason === INFLATE_FAILURE
		? BAD_TAR_GZ
		: entry;
};

/** Finds the first entry matching each predicate in a gzipped tar in one pass. */
const fromTarGz = (
	bytes: Uint8Array<ArrayBuffer>,
	matchers: ReadonlyArray<(name: string) => boolean>,
): Effect.Effect<ReadonlyArray<ZipEntry>> =>
	readTarEntries(
		new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
		matchers,
	).pipe(
		Effect.map((entries) => entries.map(normalizeTarGzEntry)),
		Effect.catch(() => Effect.succeed<ReadonlyArray<ZipEntry>>(matchers.map(() => BAD_TAR_GZ))),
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

/** Finds both `PKG-INFO` and `pyproject.toml` at the top of an sdist in one pass. */
export const readSdistMetadata = (
	filename: string,
	bytes: Uint8Array<ArrayBuffer>,
): Effect.Effect<{ readonly pkgInfo: ZipEntry; readonly pyproject: ZipEntry }> =>
	Effect.map(
		readSdistEntries(filename, bytes, [
			(name) => PKG_INFO_RE.test(name),
			(name) => PYPROJECT_RE.test(name),
		]),
		([pkgInfo, pyproject]) => ({
			pkgInfo: pkgInfo ?? { _tag: "Unreadable", reason: NO_SUCH_ENTRY },
			pyproject: pyproject ?? { _tag: "Unreadable", reason: NO_SUCH_ENTRY },
		}),
	);

/** Finds `PKG-INFO` in an sdist already downloaded. */
export const readPkgInfo = (
	filename: string,
	bytes: Uint8Array<ArrayBuffer>,
): Effect.Effect<ZipEntry> =>
	Effect.map(
		readSdistEntries(filename, bytes, [(name) => PKG_INFO_RE.test(name)]),
		([entry]) => entry ?? { _tag: "Unreadable", reason: NO_SUCH_ENTRY },
	);

/** Finds the `pyproject.toml` at the top of an sdist already downloaded. */
export const readPyproject = (
	filename: string,
	bytes: Uint8Array<ArrayBuffer>,
): Effect.Effect<ZipEntry> =>
	Effect.map(
		readSdistEntries(filename, bytes, [(name) => PYPROJECT_RE.test(name)]),
		([entry]) => entry ?? { _tag: "Unreadable", reason: NO_SUCH_ENTRY },
	);
