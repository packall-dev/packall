import type * as PlatformError from "effect/PlatformError";

import type { InputError } from "@packall/cli";
import type { BundlerError } from "@packall/core";
import { FailureReason } from "../enums/failure-reason";

/**
 * The tags a reason is known for. A tagged error outside these unions is not
 * checked here, and counts as `unknown` until it is added.
 */
export type KnownTag =
	| BundlerError["_tag"]
	| InputError["_tag"]
	| PlatformError.PlatformError["_tag"];

export const reasonByTag = {
	InputError: FailureReason.Input,
	InvalidSpecError: FailureReason.Input,
	InvalidInputFileError: FailureReason.Input,
	LockfileError: FailureReason.Lockfile,
	LockfileIncompleteError: FailureReason.Lockfile,
	LockfileOutOfDateError: FailureReason.Lockfile,
	RegistryUnreachableError: FailureReason.Unreachable,
	RegistryResponseUnavailableError: FailureReason.Opaque,
	RegistryResponseError: FailureReason.BadResponse,
	AuthenticationError: FailureReason.Auth,
	PackageNotFoundError: FailureReason.NotFound,
	VersionNotFoundError: FailureReason.NotFound,
	NoMatchingVersionsError: FailureReason.NotFound,
	IntegrityError: FailureReason.Integrity,
	ArchiveError: FailureReason.Output,
	OutputError: FailureReason.Output,
	PlatformError: FailureReason.Output,
} as const satisfies Record<KnownTag, FailureReason>;

export function isKnownTag(tag: string): tag is KnownTag {
	return Object.hasOwn(reasonByTag, tag);
}
