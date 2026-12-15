import type * as PlatformError from "effect/PlatformError";

import type { BundlerError } from "@packall/core";
import type { Host } from "@packall/host";
import type {
	ExperimentalNotEnabledError,
	InputError,
	UnknownExperimentalError,
} from "@packall/host/cli";
import { FailureReason } from "../enums/failure-reason";

/** Every tag with a reason. Any other tag counts as `unknown` until it is added here. */
export type KnownTag =
	| BundlerError["_tag"]
	| Host.ConfigError["_tag"]
	| InputError["_tag"]
	| ExperimentalNotEnabledError["_tag"]
	| UnknownExperimentalError["_tag"]
	| PlatformError.PlatformError["_tag"];

export const reasonByTag = {
	ConfigError: FailureReason.Input,
	InputError: FailureReason.Input,
	ExperimentalNotEnabledError: FailureReason.Input,
	UnknownExperimentalError: FailureReason.Input,
	InvalidSpecError: FailureReason.Input,
	InvalidInputFileError: FailureReason.Input,
	UnrecognizedInputFileError: FailureReason.Input,
	PlatformThresholdError: FailureReason.Input,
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
	VersionConflictError: FailureReason.Conflict,
	IntegrityError: FailureReason.Integrity,
	FilesRefusedError: FailureReason.Integrity,
	FilesMissingError: FailureReason.Input,
	ArchiveError: FailureReason.Output,
	OutputError: FailureReason.Output,
	PlatformError: FailureReason.Output,
} as const satisfies Record<KnownTag, FailureReason>;

export function isKnownTag(tag: string): tag is KnownTag {
	return Object.hasOwn(reasonByTag, tag);
}
