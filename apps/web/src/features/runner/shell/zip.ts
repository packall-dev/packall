import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as Stream from "effect/Stream";

export type Entry = {
	readonly path: string;
	readonly bytes: Uint8Array;
};

/** What `zip.worker.ts` sends back: the archive, or why there is none. */
export type Reply = { readonly zip: Uint8Array } | { readonly error: string };

/**
 * A ZIP of `entries`, each stored rather than deflated: the tarballs in it are
 * already compressed. Rejects with a `ZipError` for a path `Zip.encode`
 * refuses, such as one starting with a drive letter.
 */
export const createZip = (
	entries: ReadonlyArray<Entry>,
	signal?: AbortSignal,
): Promise<Uint8Array> =>
	Effect.runPromise(
		Stream.fromIterable(entries).pipe(
			Stream.map((entry) =>
				Zip.file(entry.path.replaceAll("\\", "/"), entry.bytes, { method: "Store" }),
			),
			Stream.pipeThroughChannel(Zip.encode()),
			Stream.mkUint8Array,
		),
		{ signal },
	);
