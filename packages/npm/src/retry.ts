import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";

export type RetryPolicy = {
	/** Attempts after the first. `0` disables retrying. */
	readonly maxRetries: number;
	/** Doubles on each retry. */
	readonly baseDelayMs: number;
	readonly maxDelayMs: number;
};

export const defaultRetryPolicy: RetryPolicy = {
	maxRetries: 3,
	baseDelayMs: 400,
	maxDelayMs: 5_000,
};

export const noRetry: RetryPolicy = {
	maxRetries: 0,
	baseDelayMs: 0,
	maxDelayMs: 0,
};

/**
 * The backoff schedule a policy describes: capped exponential with full jitter, a random delay in
 * `[0, backoff]`.
 *
 * `Schedule.jittered` only scales each delay by 0.8 to 1.2, so concurrent downloads that hit one
 * rate limit would retry close together. The randomness comes from `Random`, so a test can pin it.
 */
export const scheduleFor = <E>(policy: RetryPolicy): Schedule.Schedule<Duration.Duration, E> =>
	Schedule.exponential(Duration.millis(policy.baseDelayMs)).pipe(
		Schedule.modifyDelay(({ duration }) =>
			Effect.map(Random.next, (random) =>
				Duration.millis(
					Math.round(Math.min(Duration.toMillis(duration), policy.maxDelayMs) * random),
				),
			),
		),
		Schedule.upTo({ times: policy.maxRetries }),
		// Types the failure `onRetry` receives, which would otherwise be `unknown`.
		Schedule.setInputType<E>(),
	);

/**
 * Retries `effect` while `isTransient` says the failure is worth another attempt. `onRetry` is
 * called before each delay with the attempt number and the delay in use.
 */
export const retrying = <A, E, R>(
	effect: Effect.Effect<A, E, R>,
	options: {
		readonly policy: RetryPolicy;
		readonly isTransient: (error: E) => boolean;
		readonly onRetry?:
			| ((error: E, attempt: number, delayMs: number) => Effect.Effect<void, never, R>)
			| undefined;
	},
): Effect.Effect<A, E, R> => {
	const backoff = scheduleFor<E>(options.policy);
	const onRetry = options.onRetry;

	return Effect.retry(effect, {
		while: options.isTransient,
		schedule:
			onRetry === undefined
				? backoff
				: Schedule.tap(backoff, (metadata) =>
						onRetry(
							metadata.input,
							metadata.attempt,
							Duration.toMillis(metadata.duration),
						),
					),
	});
};
