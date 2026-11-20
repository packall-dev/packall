import * as Context from "effect/Context";

/**
 * Told about each failure the command catches and reports in its own words,
 * once, just before it exits with a nonzero code.
 *
 * It is not called for a defect that escapes the command, or for an
 * interruption. A reporter that throws is ignored, so the user still sees
 * the error. Does nothing unless a host provides one.
 */
export const FailureReporter = Context.Reference<(error: unknown) => void>(
	"@packall/cli/FailureReporter",
	{ defaultValue: () => () => {} },
);
