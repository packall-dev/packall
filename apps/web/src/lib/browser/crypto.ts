/**
 * `Crypto`, backed by WebCrypto.
 *
 * The four digests Effect's `Crypto` offers — SHA-1, SHA-256, SHA-384, SHA-512
 * — are exactly the four `SubtleCrypto.digest` implements, and exactly the four
 * npm publishes integrity strings for. Nothing is approximated here.
 */
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BadArgument, PlatformError } from "effect/PlatformError";

export const layerCrypto: Layer.Layer<Crypto.Crypto> = Layer.succeed(Crypto.Crypto)(
	Crypto.make({
		randomBytes: (size) => {
			const bytes = new Uint8Array(size);
			globalThis.crypto.getRandomValues(bytes);
			return bytes;
		},
		digest: (algorithm, data) =>
			Effect.tryPromise({
				// Copied rather than passed through: `Uint8Array` may be backed by a
				// `SharedArrayBuffer`, which `SubtleCrypto` does not accept.
				try: async () =>
					new Uint8Array(
						await globalThis.crypto.subtle.digest(algorithm, new Uint8Array(data)),
					),
				catch: (cause) =>
					new PlatformError(
						new BadArgument({
							module: "Crypto",
							method: "digest",
							description: `could not compute ${algorithm}`,
							cause,
						}),
					),
			}),
	}),
);
