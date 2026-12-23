import type { ValueOf } from "@packall/core";

/** One word for each kind of fix. */
export const FailureReason = {
	Input: "input",
	Lockfile: "lockfile",
	Unreachable: "unreachable",
	Opaque: "opaque",
	BadResponse: "bad-response",
	Auth: "auth",
	NotFound: "not-found",
	Conflict: "conflict",
	Integrity: "integrity",
	Output: "output",
	Unexpected: "unexpected",
	Untagged: "untagged",
	Unknown: "unknown",
} as const;

export type FailureReason = ValueOf<typeof FailureReason>;
