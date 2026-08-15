/**
 * Retry with exponential backoff, restricted to transient failures.
 *
 * Composed from `Schedule` and driven by `Effect.retry`. The distinction
 * between "retry this" and "give up now" still has to be *precise* — a 404 on
 * a package name is a permanent answer, and retrying it three times only makes
 * a typo take twelve seconds to report — but that decision belongs in
 * `Effect.retry`'s `while` predicate, not in a hand-rolled recursion. The
 * schedule then owns only what a schedule is for: how long to wait, and how
 * many times.
 *
 * Building it this way is what makes the pieces reusable rather than merely
 * correct: interruption, the `Random` service, and the schedule metadata that
 * feeds the CLI's "retrying 2/3" line all come from Effect instead of being
 * re-implemented here.
 */
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";

export type RetryPolicy = {
	/** Number of attempts *after* the first. `0` disables retrying. */
	readonly maxRetries: number;
	/** Delay before the first retry. Doubles each time. */
	readonly baseDelayMs: number;
	/** Ceiling on any single delay. */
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
 * The backoff schedule a policy describes: capped exponential, full jitter.
 *
 * `Schedule.jittered` is deliberately not used. It scales each delay by a
 * factor between 0.8 and 1.2, which spreads a herd a little; full jitter — a
 * random delay in `[0, backoff]` — decorrelates it. That matters more than it
 * looks here. Without it, a hundred concurrent downloads that hit the same rate
 * limit back off in lockstep and retry in the same millisecond, reproducing the
 * overload they were backing off from.
 *
 * Taking the randomness from `Random` rather than `Math.random` also means a
 * test can pin it by providing its own `Random` service.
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
		// The schedule's input is the failure being retried. Naming it is what lets
		// `onRetry` below receive a typed error rather than `unknown`.
		Schedule.setInputType<E>(),
	);

/**
 * Retries `effect` while `isTransient` says the failure is worth another
 * attempt.
 *
 * `onRetry` is called before each delay so the CLI can report "retrying 2/3"
 * rather than appearing to hang. It hangs off `Schedule.tap`, which sees the
 * decision the schedule just made — the failure, the attempt number and the
 * delay about to be slept — so the reported numbers are the ones actually used.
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
