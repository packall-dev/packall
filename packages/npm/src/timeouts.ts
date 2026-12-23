import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { connectTimeoutFor } from "@packall/core";

/**
 * How long the registry may take to send a response head. The body is read outside this ceiling, so
 * it does not limit a large download.
 */
export const DEFAULT_REQUEST_TIMEOUT = 10_000;

/**
 * The ceiling on the preflight check, which stays within a request timeout tighter than the
 * default.
 */
export const preflightTimeoutFor = (
	options: { readonly preflightTimeoutMs?: number | undefined },
	requestTimeout: number,
): number => options.preflightTimeoutMs ?? connectTimeoutFor(requestTimeout);

/**
 * Races an effect against a timeout that fails with the caller's own error.
 *
 * Uses `raceFirst` because `race` settles on the first success and waits out the other fiber on
 * failure, so a 404 would take the whole timeout to surface.
 */
export const withTimeout = <A, E, R>(
	effect: Effect.Effect<A, E, R>,
	ms: number,
	onTimeout: () => E,
): Effect.Effect<A, E, R> =>
	Effect.raceFirst(
		effect,
		Effect.flatMap(Effect.sleep(Duration.millis(ms)), () => Effect.fail(onTimeout())),
	);
