import { descriptors, flagDescriptors } from "@packall/cli";
import { Layouts } from "@packall/core";
import { track } from "@/lib/analytics";
import type { RunFailure, RunnerCommand, RunResult } from "@/lib/browser";
import { RunOutcome } from "@/lib/browser";
import type { DownloadKind } from "./enums/download-kind";
import { FailureReason } from "./enums/failure-reason";
import { isKnownTag, reasonByTag } from "./mappers/reason-by-tag";

const LAYOUT_FLAG = `--${descriptors.layout.name}`;

/** The long flags that read a file of input: `--file`, and `--spec-file` in either spelling. */
const FILE_FLAGS = [
	descriptors.file.name,
	descriptors.specFile.name,
	descriptors.specFile.alias,
].map((name) => `--${name}`);

/** The one-letter flags that take no value, so another can follow them in a group like `-qf`. */
const SWITCH_ALIASES: ReadonlySet<string> = new Set(
	flagDescriptors.flatMap(({ alias, type }) =>
		type._tag === "Boolean" && alias?.length === 1 ? [alias] : [],
	),
);

/** Counts a run of `command`, but not a help screen, a version or a usage error. */
export function countRun(command: RunnerCommand, args: ReadonlyArray<string>, result: RunResult) {
	if (result.hasRun) track("run", runEvent(command, args, result));
}

/** Counts a `download` that handed at least one file over, however many it was. */
export function countDownload(kind: DownloadKind) {
	track("download", { kind });
}

/**
 * What a run is counted as: the command that ran, how it ended, why it failed,
 * whether it read an attached file, and the layout it asked for.
 *
 * Every value comes from a fixed list, so nothing typed reaches the event
 * unless it names a command the terminal registers or a layout. Only whether
 * `--file` was given and the error's tag are read, never the path or the
 * message.
 */
export function runEvent(command: RunnerCommand, args: ReadonlyArray<string>, result: RunResult) {
	const outcome = outcomeOf(result);

	return {
		program: command.name,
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
 * `unknown` when nothing reported the failure or its tag has no reason yet,
 * and `untagged` when the reported error has no tag.
 */
function reasonFor(failure: RunFailure | undefined): FailureReason {
	if (failure === undefined) return FailureReason.Unknown;
	if (!failure.handled) return FailureReason.Unexpected;
	if (failure.tag === undefined) return FailureReason.Untagged;

	return isKnownTag(failure.tag) ? reasonByTag[failure.tag] : FailureReason.Unknown;
}

/**
 * Whether `--file` or `--spec-file` was given, in any spelling the parser takes. Its value is
 * never read.
 */
function readsFile(args: ReadonlyArray<string>) {
	return args.some(
		(arg) =>
			FILE_FLAGS.some((flag) => arg === flag || arg.startsWith(`${flag}=`)) ||
			groupHasFile(arg),
	);
}

/** Whether a group of short flags, such as `-f`, `-qf` or `-fpackage.json`, includes `-f`. */
function groupHasFile(arg: string) {
	if (!arg.startsWith("-") || arg.startsWith("--")) return false;

	for (const letter of arg.slice(1)) {
		if (letter === descriptors.file.alias) return true;
		if (!SWITCH_ALIASES.has(letter)) return false;
	}

	return false;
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
