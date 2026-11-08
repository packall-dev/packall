import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

import * as Effect from "effect/Effect";
import * as Tar from "effect/encoding/Tar";
import * as Stream from "effect/Stream";

/** One entry of an archive: its type, its path as recorded, its metadata and its body. */
export type ReadEntry = {
	readonly type: Tar.EntryType;
	readonly path: string;
	readonly mode: number;
	readonly uid: number;
	readonly gid: number;
	readonly mtime: number;
	readonly bytes: Uint8Array;
};

/** Every entry of the gzipped tar at `path`, in archive order. */
export const readTar = (path: string): Promise<ReadonlyArray<ReadEntry>> =>
	Effect.runPromise(
		Stream.make(new Uint8Array(gunzipSync(readFileSync(path)))).pipe(
			Stream.pipeThroughChannel(Tar.decode()),
			// Each body is read before the next entry is pulled, as the decoder requires.
			Stream.mapEffect(({ header, body }) =>
				Effect.map(Stream.runCollect(body), (chunks) => ({
					type: header.type,
					path: header.path,
					mode: header.mode,
					uid: header.uid,
					gid: header.gid,
					mtime: header.mtime.getTime(),
					bytes: Buffer.concat(chunks),
				})),
			),
			Stream.runCollect,
		),
	);
