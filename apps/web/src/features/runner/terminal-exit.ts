type ExitStep = {
	/** Whether the next Tab leaves the terminal. */
	readonly isArmed: boolean;
	/** Whether this key belongs to the browser rather than to the shell. */
	readonly isLeaving: boolean;
};

/**
 * Escape, then Tab or Shift+Tab, moves focus out of the terminal.
 *
 * Tab alone stays with the shell: prompts read it, and somebody reaching for
 * completion halfway through a line should not land on a link.
 */
export const exitStep = (isArmed: boolean, key: string): ExitStep => {
	if (key === "Tab") return { isArmed, isLeaving: isArmed };
	// Shift arrives as a key of its own on the way to Shift+Tab.
	if (key === "Shift") return { isArmed, isLeaving: false };

	return { isArmed: key === "Escape", isLeaving: false };
};
