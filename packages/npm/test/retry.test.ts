import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { TestClock } from "effect/testing";

import type { RetryPolicy } from "../src/retry.js";
import { defaultRetryPolicy, noRetry, retrying, scheduleFor } from "../src/retry.js";

/**
 * The delays the schedule decides on, without sleeping any of them.
 *
 * Stepped by hand so the assertions are about the numbers rather than about how
 * long the test takes, and with `Random` pinned so full jitter is a property
 * that can be checked rather than one that has to be tolerated.
 *
 * A spent schedule signals the end by *failing* its step rather than by
 * returning anything, so the loop stops there and returns what it collected —
 * which makes "it stopped" an assertion about a list rather than about an
 * exception with no message.
 */
const delaysOf = (policy: RetryPolicy, random: number, count: number): Promise<Array<number>> =>
	Effect.runPromise(
		Effect.gen(function* () {
			const step = yield* Schedule.toStep(scheduleFor<string>(policy));
			const delays: Array<number> = [];
			let now = 0;
			for (let index = 0; index < count; index += 1) {
				const decision = yield* Effect.option(step(now, "boom"));
				if (Option.isNone(decision)) break;
				const [, duration] = decision.value;
				delays.push(Duration.toMillis(duration));
				now += Duration.toMillis(duration);
			}
			return delays;
		}).pipe(
			Effect.provideService(Random.Random, {
				nextIntUnsafe: () => 0,
				nextDoubleUnsafe: () => random,
			}),
		),
	);

describe("scheduleFor", () => {
	const policy = { maxRetries: 5, baseDelayMs: 100, maxDelayMs: 1000 };

	it("doubles each attempt", async () => {
		await expect(delaysOf(policy, 1, 3)).resolves.toEqual([100, 200, 400]);
	});

	it("caps at maxDelay", async () => {
		await expect(delaysOf(policy, 1, 5)).resolves.toEqual([100, 200, 400, 800, 1000]);
	});

	// Without jitter, a hundred concurrent downloads that hit the same rate
	// limit all back off in lockstep and retry in the same millisecond,
	// reproducing the overload they were backing off from.
	it("applies full jitter", async () => {
		await expect(delaysOf(policy, 0, 3)).resolves.toEqual([0, 0, 0]);
		await expect(delaysOf(policy, 0.5, 3)).resolves.toEqual([50, 100, 200]);
	});

	// Asked for three decisions, a two-retry policy offers two and then stops.
	it("stops deciding once maxRetries is spent", async () => {
		await expect(delaysOf({ ...policy, maxRetries: 2 }, 1, 3)).resolves.toEqual([100, 200]);
	});

	it.effect.prop(
		"decides maxRetries delays, none past its backoff or the cap",
		{
			maxRetries: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 })),
			baseDelayMs: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000 })),
			maxDelayMs: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 })),
			random: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
		},
		({ random, ...generated }) =>
			Effect.gen(function* () {
				const delays = yield* Effect.promise(() =>
					delaysOf(generated, random, generated.maxRetries + 1),
				);

				expect(delays).toHaveLength(generated.maxRetries);
				for (const [attempt, delay] of delays.entries()) {
					expect(delay).toBeGreaterThanOrEqual(0);
					expect(delay).toBeLessThanOrEqual(
						Math.min(generated.baseDelayMs * 2 ** attempt, generated.maxDelayMs),
					);
				}
			}),
	);
});

type Retry = { readonly error: string; readonly attempt: number; readonly delayMs: number };

/** An effect that fails with `"boom"` `failures` times and then succeeds, counting its calls. */
const flaky = (failures: number) => {
	let calls = 0;
	return {
		effect: Effect.suspend(() => {
			calls += 1;
			return calls <= failures ? Effect.fail("boom") : Effect.succeed("ok");
		}),
		calls: () => calls,
	};
};

/**
 * Starts `retrying` on a child fiber and returns a way to wait for each retry it reports.
 *
 * `onRetry` runs before its delay is slept, so once a test has taken a retry it can advance
 * the clock across exactly that delay.
 */
const startRetrying = (effect: Effect.Effect<string, string>, policy: RetryPolicy) =>
	Effect.gen(function* () {
		const retries = yield* Queue.unbounded<Retry>();
		const fiber = yield* retrying(effect, {
			policy,
			isTransient: () => true,
			onRetry: (error, attempt, delayMs) =>
				Effect.asVoid(Queue.offer(retries, { error, attempt, delayMs })),
		}).pipe(Effect.forkChild);
		return { fiber, nextRetry: Queue.take(retries), pending: Queue.size(retries) };
	});

/** Pins full jitter to its ceiling, so every delay is the whole backoff. */
const atCeiling = Effect.provideService(Random.Random, {
	nextIntUnsafe: () => 0,
	nextDoubleUnsafe: () => 1,
});

describe("retrying", () => {
	const policy = { maxRetries: 3, baseDelayMs: 100, maxDelayMs: 1_000 };

	it("returns the first success without retrying", async () => {
		let calls = 0;
		const result = await Effect.runPromise(
			retrying(
				Effect.sync(() => {
					calls += 1;
					return "ok";
				}),
				{ policy, isTransient: () => true },
			),
		);
		expect(result).toBe("ok");
		expect(calls).toBe(1);
	});

	it.effect("retries until it succeeds", () =>
		Effect.gen(function* () {
			const { effect, calls } = flaky(2);
			const { fiber, nextRetry } = yield* startRetrying(effect, policy);

			for (const delayMs of [100, 200]) {
				expect((yield* nextRetry).delayMs).toBe(delayMs);
				yield* TestClock.adjust(delayMs);
			}

			expect(yield* Fiber.join(fiber)).toBe("ok");
			expect(calls()).toBe(3);
		}).pipe(atCeiling),
	);

	it.effect("gives up after maxRetries and surfaces the last failure", () =>
		Effect.gen(function* () {
			const { effect, calls } = flaky(Number.POSITIVE_INFINITY);
			const { fiber, nextRetry } = yield* startRetrying(effect, policy);

			for (const delayMs of [100, 200, 400]) {
				expect((yield* nextRetry).delayMs).toBe(delayMs);
				yield* TestClock.adjust(delayMs);
			}

			expect(yield* Effect.flip(Fiber.join(fiber))).toBe("boom");
			expect(calls()).toBe(4); // the first attempt plus three retries
		}).pipe(atCeiling),
	);

	// A permanent failure retried three times just makes a clear error slow.
	it("does not retry a permanent failure", async () => {
		let calls = 0;
		const effect = Effect.suspend(() => {
			calls += 1;
			return Effect.fail("permanent");
		});
		await expect(
			Effect.runPromise(retrying(effect, { policy, isTransient: () => false })),
		).rejects.toThrow("permanent");
		expect(calls).toBe(1);
	});

	it("does nothing at all under the no-retry policy", async () => {
		let calls = 0;
		const effect = Effect.suspend(() => {
			calls += 1;
			return Effect.fail("boom");
		});
		await expect(
			Effect.runPromise(retrying(effect, { policy: noRetry, isTransient: () => true })),
		).rejects.toThrow("boom");
		expect(calls).toBe(1);
	});

	it.effect("reports each retry so a pause never looks like a hang", () =>
		Effect.gen(function* () {
			const { effect, calls } = flaky(2);
			const { fiber, nextRetry } = yield* startRetrying(effect, {
				maxRetries: 3,
				baseDelayMs: 100,
				maxDelayMs: 200,
			});

			expect(yield* nextRetry).toEqual({ error: "boom", attempt: 1, delayMs: 100 });
			expect(calls()).toBe(1);
			yield* TestClock.adjust(99);
			expect(calls()).toBe(1);
			yield* TestClock.adjust(1);

			expect(yield* nextRetry).toEqual({ error: "boom", attempt: 2, delayMs: 200 });
			expect(calls()).toBe(2);
			yield* TestClock.adjust(199);
			expect(calls()).toBe(2);
			yield* TestClock.adjust(1);

			expect(yield* Fiber.join(fiber)).toBe("ok");
			expect(calls()).toBe(3);
		}).pipe(atCeiling),
	);

	// Ctrl-C during a backoff has to end the run there, not after one more attempt.
	it.effect("stops when interrupted during a backoff", () =>
		Effect.gen(function* () {
			const { effect, calls } = flaky(Number.POSITIVE_INFINITY);
			const { fiber, nextRetry, pending } = yield* startRetrying(effect, policy);

			yield* nextRetry;
			yield* Fiber.interrupt(fiber);
			yield* TestClock.adjust(policy.maxDelayMs * 10);

			expect(calls()).toBe(1);
			expect(yield* pending).toBe(0);
		}).pipe(atCeiling),
	);

	it("ships a sane default policy", () => {
		expect(defaultRetryPolicy.maxRetries).toBeGreaterThan(0);
		expect(defaultRetryPolicy.maxDelayMs).toBeGreaterThan(defaultRetryPolicy.baseDelayMs);
	});
});
