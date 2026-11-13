import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as Stream from "effect/Stream";

type Entry = {
	readonly path: string;
	readonly bytes: Uint8Array;
};

/**
 * A ZIP of `entries`, each stored rather than deflated: the tarballs in it are
 * already compressed. Fails with a `ZipError` for a path `Zip.encode` refuses.
 */
export const createZip = (entries: ReadonlyArray<Entry>): Promise<Uint8Array> =>
	Effect.runPromise(
		Stream.fromIterable(entries).pipe(
			Stream.map((entry) =>
				Zip.file(entry.path.replaceAll("\\", "/"), entry.bytes, { method: "Store" }),
			),
			Stream.pipeThroughChannel(Zip.encode()),
			Stream.mkUint8Array,
		),
	);
