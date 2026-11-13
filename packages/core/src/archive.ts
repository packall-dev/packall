import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Tar from "effect/encoding/Tar";
import * as FileSystem from "effect/FileSystem";
import type { PlatformError } from "effect/PlatformError";
import * as Stream from "effect/Stream";

import { ArchiveError } from "./errors.js";
import * as Progress from "./progress.js";

/** A finished archive. */
export type ArchiveResult = {
	readonly path: string;
	readonly bytes: number;
};

/** What to pack, and where to put it. */
export type CreateArchiveOptions = {
	readonly cwd: string;
	/** Entry paths, relative to `cwd` and separated by `/` on every platform. */
	readonly entries: ReadonlyArray<string>;
	readonly outPath: string;
	readonly gzipLevel?: number | undefined;
};

export declare namespace Archiver {
	/** The packing backend. */
	export type Service = {
		/**
		 * Packs `entries` (paths relative to `cwd`) into a gzipped tar at
		 * `outPath`.
		 *
		 * Implementations must produce byte-identical output for identical inputs —
		 * normalised uid/gid/mtime, entries in a stable order — because a security
		 * team diffing two bundles, or re-deriving one from its manifest, is a
		 * thing that actually happens.
		 */
		readonly create: (
			options: CreateArchiveOptions,
		) => Effect.Effect<ArchiveResult, ArchiveError | PlatformError, FileSystem.FileSystem>;
	};
}

/**
 * Service tag for archive creation.
 *
 * Packing is a service rather than a plain function because compression is the
 * host's: Node has zlib and its levels, and a page has only `CompressionStream`.
 * The tar itself is the same on both, from {@link streamTar} over the injected
 * filesystem. Provide `layerArchiver` from `@packall/core/node`, or an
 * implementation of your own.
 */
export class Archiver extends Context.Service<Archiver, Archiver.Service>()(
	"@packall/core/Archiver",
) {}

/**
 * The tar of `entries` under `cwd`, uncompressed, for an `Archiver` to gzip
 * and write.
 *
 * Each entry is a path relative to `cwd`, separated by `/` on every platform,
 * and is written under that name. A directory is written with everything under
 * it, sorted at every level, so the same tree gives the same bytes on every
 * platform. Modes, ownership and timestamps are `Tar.encode`'s fixed defaults:
 * 0644 for a file, 0755 for a directory, uid and gid 0, and an mtime at the
 * epoch. A file is always written whole, never as a link to another entry, and
 * a symbolic link is followed. A file of up to 1 MiB is read whole, up to four
 * at once ahead of the encoder; a larger one streams from `FileSystem.stream`.
 * `outPath` only names the archive in the `ArchiveError` an encoding failure
 * becomes.
 */
export const streamTar = (
	options: Pick<CreateArchiveOptions, "cwd" | "entries" | "outPath">,
): Stream.Stream<Uint8Array, ArchiveError | PlatformError, FileSystem.FileSystem> =>
	Stream.unwrap(
		Effect.gen(function* () {
			const fileSystem = yield* FileSystem.FileSystem;
			return Stream.fromIterable(options.entries.toSorted()).pipe(
				Stream.flatMap((entry) => entriesUnder(fileSystem, options.cwd, entry)),
				// Each small file is read ahead, a few at a time, while the
				// encoder is still writing the ones before it.
				Stream.mapEffect((load) => load, { concurrency: READ_AHEAD }),
				Stream.pipeThroughChannel(
					Tar.encode<PlatformError, unknown, Tar.Entry<PlatformError>>(),
				),
				Stream.mapError((error) =>
					Tar.isTarError(error)
						? new ArchiveError(options.outPath, error.message, { cause: error })
						: error,
				),
			);
		}),
	);

/** How many files {@link streamTar} reads at once. */
const READ_AHEAD = 4;

/** The largest file read whole; anything bigger streams, one at a time. */
const READ_WHOLE_MAX_BYTES = 1024 * 1024;

/**
 * `entry`, and everything under it if it is a directory, each as the effect
 * that loads it.
 */
const entriesUnder = (
	fileSystem: FileSystem.FileSystem,
	cwd: string,
	entry: string,
): Stream.Stream<Effect.Effect<Tar.Entry<PlatformError>, PlatformError>, PlatformError> =>
	Stream.unwrap(
		Effect.gen(function* () {
			const path = `${cwd}/${entry}`;
			const info = yield* fileSystem.stat(path);

			if (info.type !== "Directory") {
				const size = Number(info.size);
				return Stream.succeed(
					size <= READ_WHOLE_MAX_BYTES
						? Effect.map(fileSystem.readFile(path), (bytes) => Tar.file(entry, bytes))
						: Effect.succeed(Tar.fileStream(entry, size, fileSystem.stream(path))),
				);
			}

			const names = yield* fileSystem.readDirectory(path);
			return Stream.succeed<Effect.Effect<Tar.Entry<PlatformError>, PlatformError>>(
				Effect.succeed(Tar.directory(entry)),
			).pipe(
				Stream.concat(
					Stream.fromIterable(names.toSorted()).pipe(
						Stream.flatMap((name) => entriesUnder(fileSystem, cwd, `${entry}/${name}`)),
					),
				),
			);
		}),
	);

/**
 * Packs an archive with whichever backend is installed.
 *
 * The progress events are emitted here rather than inside the backends, so
 * every implementation reports identically and a new one cannot forget to.
 */
export const createArchive = (
	options: CreateArchiveOptions,
): Effect.Effect<
	ArchiveResult,
	ArchiveError | PlatformError,
	Archiver | FileSystem.FileSystem | Progress.Progress
> =>
	Effect.gen(function* () {
		const archiver = yield* Archiver;

		yield* Progress.emit({
			_tag: "ArchiveStarted",
			path: options.outPath,
			entryCount: options.entries.length,
		});

		const result = yield* archiver.create(options);

		yield* Progress.emit({
			_tag: "ArchiveCompleted",
			path: result.path,
			bytes: result.bytes,
		});

		return result;
	});
