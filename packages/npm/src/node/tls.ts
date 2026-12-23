import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { TlsSettings } from "@packall/core";
import { tlsConfigFor } from "../npmrc/tls.js";
import type { NpmrcConfig } from "../npmrc/types.js";

export type ResolvedTls = {
	readonly settings: TlsSettings;
	readonly warnings: ReadonlyArray<string>;
};

/**
 * Reads `cafile` and adds it to the inline `ca` entries.
 *
 * An unreadable `cafile` is a warning rather than a failure, because the system store may still
 * complete the run. Without the warning, a typo in the path would surface as a certificate error
 * that names nothing.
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
				ca: [contents, ...tls.ca],
			},
			warnings: [],
		};
	});
