import type { RouterHistory } from "@tanstack/react-router";

import { parseSearch } from "@/lib/router";
import type { CommandState } from "./command";
import { fromSearch, toSearchString } from "./share";

const commandAt = (history: RouterHistory): CommandState =>
	fromSearch(parseSearch(history.location.search));

/**
 * How `state` gets into the address, or `undefined` when it is already there.
 *
 * An address can describe the command and still say more: an older spelling, an
 * unknown parameter or a withheld one such as `?registry=`. Share copies the
 * address, so it is rewritten, without adding an entry for an edit nobody made.
 */
export const addressWriteFor = (
	history: RouterHistory,
	state: CommandState,
): "push" | "replace" | undefined => {
	const search = toSearchString(state);
	if (history.location.search === search) return undefined;

	return toSearchString(commandAt(history)) === search ? "replace" : "push";
};

/**
 * Calls `restore` with the command of each runner entry Back or Forward lands on.
 *
 * Pushes and replacements are skipped: the runner writes those itself, and
 * reading one back could undo an edit made since.
 */
export const onTraversal = (
	history: RouterHistory,
	restore: (command: CommandState) => void,
): (() => void) =>
	history.subscribe(({ location, action }) => {
		if (action.type === "PUSH" || action.type === "REPLACE") return;
		if (!/^\/run(?:\/|$)/.test(location.pathname)) return;

		restore(commandAt(history));
	});
