/**
 * Turning a staged directory tree into a gzipped tarball.
 *
 * A service rather than a function, because packing is the one step that has
 * to be implemented differently per platform. Everywhere else the engine
 * reaches the disk through `effect/FileSystem`, which is what lets an in-memory
 * filesystem carry the whole pipeline — but a tar writer is not filesystem
 * access, it is a format, and `node-tar` reads the paths it is given with
 * Node's own `fs` rather than through the injected service. Left as a direct
 * call, packing would quietly bypass the abstraction the rest of the engine
 * depends on, which stays invisible until something other than Node provides
 * the filesystem.
 *
 * The implementations live outside this module — `@packall/core/node` for
 * Node, a Web Streams writer in the browser — so nothing platform-specific is
 * reachable from the engine's own graph.
 */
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

/** Service tag for archive creation. */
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
