import * as Terminal from "effect/Terminal";

// Effect marks the active item in a multiselect and a toggle only with
// underline. Keep cursor movement and erasure, and strip only SGR sequences.
const UNDERLINE = "\u001b[4m";
// oxlint-disable-next-line no-control-regex -- SGR starts with the terminal's Escape character.
const STYLE = /\u001b\[[\d;]*m/g;
export const unstyled = (text: string) => text.replaceAll(STYLE, "");

// Use the space before the active title so the row's width is unchanged.
export const unstyledMenu = (terminal: Terminal.Terminal) =>
	Terminal.make({
		...terminal,
		display: (text) => terminal.display(unstyled(text.replaceAll(" " + UNDERLINE, ">"))),
	});

export const unstyledWizard = (frame: string) => {
	const text = unstyled(frame);
	if (!text.includes("Run this command?") || !text.trimEnd().endsWith("yes / no")) return text;
	return unstyled(frame.replace(UNDERLINE, "> "));
};
