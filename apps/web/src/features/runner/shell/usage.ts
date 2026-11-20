import type * as PlatformError from "effect/PlatformError";

import type { InputError } from "@packall/cli";
import { descriptors } from "@packall/cli";
import type { BundlerError, ValueOf } from "@packall/core";
import { Layouts } from "@packall/core";
import { track } from "@/lib/analytics";
import type { RunFailure, RunResult } from "@/lib/browser";
import { RunOutcome } from "@/lib/browser";

const LAYOUT_FLAG = `--${descriptors.layout.name}`;

/** `--file` in every spelling the parser takes. Its value is never read. */
const FILE_FLAGS: ReadonlyArray<string> = [
	`--${descriptors.file.name}`,
	`-${descriptors.file.alias}`,
];

/** Why a failed run failed, in as few words as tell the fixes apart. */
const FailureReason = {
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

type FailureReason = ValueOf<typeof FailureReason>;

/**
 * The tags a reason is known for. A tagged error outside these unions is not
 * checked here, and counts as `unknown` until it is added.
 */
type KnownTag = BundlerError["_tag"] | InputError["_tag"] | PlatformError.PlatformError["_tag"];

const reasonByTag = {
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

/** How a download reached the browser: files one by one, or packed into a ZIP. */
export const DownloadKind = {
	File: "file",
	Zip: "zip",
} as const;

export type DownloadKind = ValueOf<typeof DownloadKind>;

/** Counts a `packall` run, but not a help screen, a version or a usage error. */
export function countRun(args: ReadonlyArray<string>, result: RunResult) {
	if (result.hasRun) track("run", runEvent(args, result));
}

/** Counts a `download` that handed at least one file over, however many it was. */
export function countDownload(kind: DownloadKind) {
	track("download", { kind });
}

/**
 * What a run is counted as: how it ended and why it failed, whether it read
 * an attached file, and the layout that was asked for.
 *
 * Every value comes from a fixed vocabulary, so nothing typed on the command
 * line reaches the event unless it names a layout. `--file` counts by its
 * presence, and a failure by its error's tag; neither's text is read.
 */
export function runEvent(args: ReadonlyArray<string>, result: RunResult) {
	const outcome = outcomeOf(result);

	return {
		outcome,
		...(outcome === "failed" && { reason: reasonFor(result.failure) }),
		input: readsFile(args) ? "file" : "typed",
		layout: requestedLayout(args),
	};
}

function outcomeOf(result: RunResult) {
	if (result.outcome === RunOutcome.Interrupted) return "interrupted";
	return result.exitCode === 0 ? "succeeded" : "failed";
}

/**
 * A failure nothing reported, or one whose tag has no reason yet, is
 * `unknown`. A reported error with no tag at all is `untagged`.
 */
function reasonFor(failure: RunFailure | undefined): FailureReason {
	if (failure === undefined) return FailureReason.Unknown;
	if (!failure.handled) return FailureReason.Unexpected;
	if (failure.tag === undefined) return FailureReason.Untagged;

	return isKnownTag(failure.tag) ? reasonByTag[failure.tag] : FailureReason.Unknown;
}

function isKnownTag(tag: string): tag is KnownTag {
	return Object.hasOwn(reasonByTag, tag);
}

function readsFile(args: ReadonlyArray<string>) {
	return args.some((arg) =>
		FILE_FLAGS.some((flag) => arg === flag || arg.startsWith(`${flag}=`)),
	);
}

/** The flag as typed rather than the layout the run settled on, which a prompt can change. */
function requestedLayout(args: ReadonlyArray<string>) {
	for (const [index, arg] of args.entries()) {
		if (arg === LAYOUT_FLAG) return layoutNamed(args[index + 1]);
		if (arg.startsWith(`${LAYOUT_FLAG}=`))
			return layoutNamed(arg.slice(LAYOUT_FLAG.length + 1));
	}

	return "default";
}

function layoutNamed(value: string | undefined) {
	return Layouts.find((layout) => layout === value) ?? "invalid";
}
