import { descriptors } from "@packall/cli";
import { Layouts } from "@packall/core";
import { track } from "@/lib/analytics";
import type { RunFailure, RunResult } from "@/lib/browser";
import { RunOutcome } from "@/lib/browser";
import type { DownloadKind } from "./enums/download-kind";
import { FailureReason } from "./enums/failure-reason";
import { isKnownTag, reasonByTag } from "./mappers/reason-by-tag";

const LAYOUT_FLAG = `--${descriptors.layout.name}`;

/** `--file` in every spelling the parser takes. Its value is never read. */
const FILE_FLAGS: ReadonlyArray<string> = [
	`--${descriptors.file.name}`,
	`-${descriptors.file.alias}`,
];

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
