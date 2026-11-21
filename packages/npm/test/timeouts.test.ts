import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { TestClock } from "effect/testing";

import { withTimeout } from "../src/timeouts.js";

const CEILING_MS = 10_000;

/**
 * A request the test settles by hand, and `withTimeout` around it on a child fiber.
 *
 * It returns once the request is in flight, so an interrupt always finds it running.
 * `released` completes when the request is interrupted, which is how losing the race shows.
 * `timeouts` counts calls to `onTimeout`, which runs only once the ceiling has won.
 */
const startRequest = Effect.gen(function* () {
	const answer = yield* Deferred.make<string, string>();
	const started = yield* Deferred.make<void>();
	const released = yield* Deferred.make<void>();
	let timeouts = 0;
	const fiber = yield* withTimeout(
		Deferred.succeed(started, undefined).pipe(
			Effect.andThen(Deferred.await(answer)),
			Effect.onInterrupt(() => Deferred.succeed(released, undefined)),
		),
		CEILING_MS,
		() => {
			timeouts += 1;
			return "timed out";
		},
	).pipe(Effect.forkChild);
	yield* Deferred.await(started);
	return { answer, released, fiber, timeouts: () => timeouts };
});

describe("withTimeout", () => {
	it.effect("returns an answer that arrives before the ceiling", () =>
		Effect.gen(function* () {
			const { answer, fiber, timeouts } = yield* startRequest;

			yield* TestClock.adjust(CEILING_MS - 1);
			yield* Deferred.succeed(answer, "ok");

			expect(yield* Fiber.join(fiber)).toBe("ok");
			yield* TestClock.adjust(CEILING_MS);
			expect(timeouts()).toBe(0);
		}),
	);

	// With `race` in place of `raceFirst`, the failure would wait out the ceiling,
	// and this join would hang until Vitest's timeout.
	it.effect("reports a failure the moment it arrives, without waiting out the ceiling", () =>
		Effect.gen(function* () {
			const { answer, fiber, timeouts } = yield* startRequest;

			yield* Deferred.fail(answer, "refused");

			expect(yield* Effect.flip(Fiber.join(fiber))).toBe("refused");
			yield* TestClock.adjust(CEILING_MS);
			expect(timeouts()).toBe(0);
		}),
	);

	it.effect("fails at the ceiling, not before, and interrupts the request", () =>
		Effect.gen(function* () {
			const { released, fiber, timeouts } = yield* startRequest;

			yield* TestClock.adjust(CEILING_MS - 1);
			expect(timeouts()).toBe(0);
			expect(yield* Deferred.isDone(released)).toBe(false);

			yield* TestClock.adjust(1);
			expect(yield* Effect.flip(Fiber.join(fiber))).toBe("timed out");
			expect(timeouts()).toBe(1);
			expect(yield* Deferred.isDone(released)).toBe(true);
		}),
	);

	it.effect("leaves no timeout behind when the caller interrupts it", () =>
		Effect.gen(function* () {
			const { released, fiber, timeouts } = yield* startRequest;

			yield* Fiber.interrupt(fiber);
			yield* TestClock.adjust(CEILING_MS);

			expect(timeouts()).toBe(0);
			expect(yield* Deferred.isDone(released)).toBe(true);
		}),
	);
});
