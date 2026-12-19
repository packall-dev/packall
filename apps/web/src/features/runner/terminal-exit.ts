type ExitStep = {
	/** Whether the next Tab leaves the terminal. */
	readonly isArmed: boolean;
	/** Whether to keep this key from the shell, so the browser moves focus. */
	readonly isLeaving: boolean;
};

/**
 * Escape, then Tab or Shift+Tab, leaves the terminal. Tab alone goes to the
 * shell, because prompts read it.
 */
export const exitStep = (isArmed: boolean, key: string): ExitStep => {
	if (key === "Tab") return { isArmed, isLeaving: isArmed };
	// Shift+Tab sends a Shift key first.
	if (key === "Shift") return { isArmed, isLeaving: false };

	return { isArmed: key === "Escape", isLeaving: false };
};
