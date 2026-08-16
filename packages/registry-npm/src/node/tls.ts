/**
 * Resolving `cafile` against a real filesystem.
 *
 * The only part of TLS configuration that needs one, and therefore the only
 * part that lives behind `/node`. Everything else about it is string handling
 * in `../npmrc/tls.ts`.
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { TlsSettings } from "../npmrc/tls.js";
import { tlsConfigFor } from "../npmrc/tls.js";
import type { NpmrcConfig } from "../npmrc/types.js";

/** TLS settings, and anything the reader should know about how they were reached. */
export type ResolvedTls = {
	readonly settings: TlsSettings;
	readonly warnings: ReadonlyArray<string>;
};

/**
 * Reads `cafile` and folds it in with the inline `ca` entries.
 *
 * An unreadable `cafile` is a **warning rather than a failure**, and the two
 * options were weighed: erroring would stop a run that a correctly-configured
 * system store might well have completed anyway. What it must not do is stay
 * quiet — a typo in the path would otherwise surface as a certificate error
 * naming nothing, which is the exact experience this module exists to remove.
 */
export const resolveTls = (
	config: NpmrcConfig,
): Effect.Effect<ResolvedTls, never, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const tls = tlsConfigFor(config);
		if (tls.caFile === undefined) {
			return {
				settings: { rejectUnauthorized: tls.rejectUnauthorized, ca: tls.ca },
				warnings: [],
			};
		}

		const fs = yield* FileSystem.FileSystem;
		const contents = yield* fs
			.readFileString(tls.caFile)
			.pipe(Effect.orElseSucceed((): string | null => null));

		if (contents === null) {
			return {
				settings: { rejectUnauthorized: tls.rejectUnauthorized, ca: tls.ca },
				warnings: [
					`cafile ${tls.caFile} could not be read — continuing with this machine's trust store`,
				],
			};
		}

		return {
			settings: {
				rejectUnauthorized: tls.rejectUnauthorized,
				// The file first: it is the more deliberate of the two, and a bundle
				// containing several CAs is exactly what `cafile` is for.
				ca: [contents, ...tls.ca],
			},
			warnings: [],
		};
	});
