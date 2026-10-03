import type { BundleCommand } from "@packall/cli";
import { descriptors } from "@packall/cli";
import { Layouts } from "@packall/core";
import { track } from "@/lib/analytics";
import type { RunResult } from "@/lib/browser";
import { RunOutcome } from "@/lib/browser";

const LAYOUT_FLAG = `--${descriptors.layout.name}`;

/** Counts a run of `command`, but not a help screen, a version or a usage error. */
export function countRun(command: BundleCommand, args: ReadonlyArray<string>, result: RunResult) {
	if (result.hasRun) track("run", runEvent(command, args, result));
}

/** Counts a `download` that handed at least one file over, however many it was. */
export function countDownload() {
	track("download");
}

/**
 * What a run is counted as: the command that ran, how it ended, and the layout
 * that was asked for.
 *
 * All three come from fixed vocabularies, so nothing typed on the command line
 * reaches the event unless it names a command the terminal registers or a
 * layout.
 */
export function runEvent(command: BundleCommand, args: ReadonlyArray<string>, result: RunResult) {
	return { program: command.name, outcome: outcomeOf(result), layout: requestedLayout(args) };
}

function outcomeOf(result: RunResult) {
	if (result.outcome === RunOutcome.Interrupted) return "interrupted";
	return result.exitCode === 0 ? "succeeded" : "failed";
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
