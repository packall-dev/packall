import type { ValueOf } from "@packall/core";

/** Why a failed run failed, in as few words as tell the fixes apart. */
export const FailureReason = {
	Input: "input",
	Lockfile: "lockfile",
	Unreachable: "unreachable",
	Opaque: "opaque",
	BadResponse: "bad-response",
	Auth: "auth",
	NotFound: "not-found",
	Integrity: "integrity",
	Output: "output",
	Unexpected: "unexpected",
	Untagged: "untagged",
	Unknown: "unknown",
} as const;

export type FailureReason = ValueOf<typeof FailureReason>;
