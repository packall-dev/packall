import { descriptors } from "@packall/cli";
import { Layouts } from "@packall/core";
import type { RunResult } from "@/lib/browser";
import { RunOutcome } from "@/lib/browser";
import { track } from "@/lib/umami";

const LAYOUT_FLAG = `--${descriptors.layout.name}`;

/** Counts a finished `packall` run. */
export function countRun(args: ReadonlyArray<string>, result: RunResult) {
	track("run", runEvent(args, result));
}

/** `onDownload`, counting each file it hands to the browser. */
export function countingDownloads(onDownload: (path: string, bytes: Uint8Array) => void) {
	return (path: string, bytes: Uint8Array) => {
		onDownload(path, bytes);
		track("download");
	};
}

/**
 * What a run is counted as: how it ended, and the layout that was asked for.
 *
 * Both come from fixed vocabularies, so nothing typed on the command line
 * reaches the event unless it names a layout.
 */
export function runEvent(args: ReadonlyArray<string>, result: RunResult) {
	return { outcome: outcomeOf(result), layout: requestedLayout(args) };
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
