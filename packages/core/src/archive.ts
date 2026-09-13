import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type { PlatformError } from "effect/PlatformError";

import type { ArchiveError } from "./errors.js";
import * as Progress from "./progress.js";

/** A finished archive. */
export type ArchiveResult = {
	readonly path: string;
	readonly bytes: number;
};

/** What to pack, and where to put it. */
export type CreateArchiveOptions = {
	readonly cwd: string;
	/** Entry paths, relative to `cwd`. */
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
 * Packing is a service rather than a plain function because it is the one step
 * that cannot go through `effect/FileSystem`: a tar writer reads the paths it
 * is handed with the host's own file APIs, so a direct call would bypass the
 * injected filesystem the rest of the engine runs on. Provide `layerArchiver`
 * from `@packall/core/node`, or an implementation of your own.
 */
export class Archiver extends Context.Service<Archiver, Archiver.Service>()(
	"@packall/core/Archiver",
) {}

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
