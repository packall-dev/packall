import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";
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
});

describe("retrying", () => {
	const transientPolicy = { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 2 };

	it("returns the first success without retrying", async () => {
		let calls = 0;
		const result = await Effect.runPromise(
			retrying(
				Effect.sync(() => {
					calls += 1;
					return "ok";
				}),
				{ policy: transientPolicy, isTransient: () => true },
			),
		);
		expect(result).toBe("ok");
		expect(calls).toBe(1);
	});

	it("retries until it succeeds", async () => {
		let calls = 0;
		const effect = Effect.suspend(() => {
			calls += 1;
			return calls < 3 ? Effect.fail("boom") : Effect.succeed("ok");
		});
		const result = await Effect.runPromise(
			retrying(effect, { policy: transientPolicy, isTransient: () => true }),
		);
		expect(result).toBe("ok");
		expect(calls).toBe(3);
	});

	it("gives up after maxRetries and surfaces the last failure", async () => {
		let calls = 0;
		const effect = Effect.suspend(() => {
			calls += 1;
			return Effect.fail("boom");
		});
		await expect(
			Effect.runPromise(
				retrying(effect, { policy: transientPolicy, isTransient: () => true }),
			),
		).rejects.toThrow("boom");
		expect(calls).toBe(4); // the first attempt plus three retries
	});

	// A permanent failure retried three times just makes a clear error slow.
	it("does not retry a permanent failure", async () => {
		let calls = 0;
		const effect = Effect.suspend(() => {
			calls += 1;
			return Effect.fail("permanent");
		});
		await expect(
			Effect.runPromise(
				retrying(effect, { policy: transientPolicy, isTransient: () => false }),
			),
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
			const firstRetry = yield* Deferred.make<void>();
			const secondRetry = yield* Deferred.make<void>();
			const seen: Array<{ error: string; attempt: number; delayMs: number }> = [];
			let calls = 0;
			const effect = Effect.suspend(() => {
				calls += 1;
				return calls < 3 ? Effect.fail("boom") : Effect.succeed("ok");
			});
			const fiber = yield* retrying(effect, {
				policy: { maxRetries: 3, baseDelayMs: 100, maxDelayMs: 200 },
				isTransient: () => true,
				onRetry: (error, attempt, delayMs) =>
					Effect.gen(function* () {
						seen.push({ error, attempt, delayMs });
						yield* Deferred.succeed(
							attempt === 1 ? firstRetry : secondRetry,
							undefined,
						);
					}),
			}).pipe(Effect.forkChild);

			yield* Deferred.await(firstRetry);
			expect(calls).toBe(1);
			expect(seen).toEqual([{ error: "boom", attempt: 1, delayMs: 100 }]);
			yield* TestClock.adjust(99);
			expect(calls).toBe(1);
			yield* TestClock.adjust(1);
			yield* Deferred.await(secondRetry);
			expect(calls).toBe(2);
			expect(seen).toEqual([
				{ error: "boom", attempt: 1, delayMs: 100 },
				{ error: "boom", attempt: 2, delayMs: 200 },
			]);
			yield* TestClock.adjust(199);
			expect(calls).toBe(2);
			yield* TestClock.adjust(1);
			expect(yield* Fiber.join(fiber)).toBe("ok");
			expect(calls).toBe(3);
		}).pipe(
			Effect.provideService(Random.Random, {
				nextIntUnsafe: () => 0,
				nextDoubleUnsafe: () => 1,
			}),
		),
	);

	it("ships a sane default policy", () => {
		expect(defaultRetryPolicy.maxRetries).toBeGreaterThan(0);
		expect(defaultRetryPolicy.maxDelayMs).toBeGreaterThan(defaultRetryPolicy.baseDelayMs);
	});
});
