import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { connectTimeoutFor } from "@packall/core";

/**
 * How long a single request may take to *answer*.
 *
 * Not how long a download may take: `get` is timed out around the exchange up
 * to the response head, and the body is read afterwards, outside this ceiling.
 * So this bounds silence from the registry, not transfer time — a 200MB tarball
 * over a slow VPN is unaffected by it, which is what makes ten seconds a
 * reasonable default rather than a tight one. A registry that has sent nothing
 * at all in ten seconds is not about to.
 */
export const DEFAULT_REQUEST_TIMEOUT = 10_000;

/**
 * The ceiling on the preflight check.
 *
 * Preflight exists so a dead network is reported before any real work starts,
 * which means it has to respect a caller asking for something tighter than the
 * default: without the `min`, `--timeout 3000` would still sit for the full
 * ten seconds before reporting the registry down.
 */
export const preflightTimeoutFor = (
	options: { readonly preflightTimeoutMs?: number | undefined },
	requestTimeout: number,
): number => options.preflightTimeoutMs ?? connectTimeoutFor(requestTimeout);

/**
 * Races an effect against a timeout.
 *
 * `raceFirst` + `Effect.sleep` rather than `Effect.timeout` so the failure type
 * stays exactly ours — the caller gets a `RegistryUnreachableError` naming the
 * host, not a generic timeout defect.
 *
 * It must be `raceFirst`, not `race`. `race` settles on the first *success* and
 * waits out the other fiber on failure, which meant every registry error sat
 * here for the full timeout before being reported: a 404 for a mistyped package
 * took the whole request ceiling to surface. `raceFirst` settles on the
 * first fiber to complete either way, and interrupts the loser — so a real
 * answer, including a failing one, is reported the moment it arrives.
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
