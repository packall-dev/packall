/**
 * The line editor, which is the part of a terminal nobody writes twice.
 *
 * Every one of these is an assertion about *bytes*, because that is what the
 * screen sees. "The cursor is in the right place" is not observable from a
 * page without looking at it, and looking at it is exactly the check that stops
 * being done. So the tests assert the escape sequences, and the reason each
 * file in `shell/` is pure is that they can.
 */
import { describe, expect, it } from "vitest";

import type { Editor, KeyResult } from "../src/features/runner/shell/line";
import { applyKey, emptyEditor, splitKeys } from "../src/features/runner/shell/line";

const ESC = "\u001b";
const CLEAR_LINE = `\r${ESC}[2K`;
const PROMPT = `${ESC}[2m$${ESC}[0m `;

/** Feeds a chunk of input the way the session does, keeping the last result. */
const feed = (data: string, from: Editor = emptyEditor) => {
	let editor = from;
	let output = "";
	const submitted: Array<string> = [];

	for (const key of splitKeys(data)) {
		const result: KeyResult = applyKey(editor, key);
		editor = result.editor;
		output += result.output;
		if (result._tag === "Submit") submitted.push(result.line);
	}

	return { editor, output, submitted };
};

describe("splitKeys", () => {
	it("keeps a run of printable characters together", () => {
		expect(splitKeys("packall react")).toEqual(["packall react"]);
	});

	it("takes an escape sequence as one key", () => {
		expect(splitKeys(`${ESC}[A`)).toEqual([`${ESC}[A`]);
		expect(splitKeys(`${ESC}[3~`)).toEqual([`${ESC}[3~`]);
	});

	it("separates control characters from the text around them", () => {
		expect(splitKeys(`ab\u007fc\r`)).toEqual(["ab", "\u007f", "c", "\r"]);
	});

	it("splits a pasted multi-line block at its newlines", () => {
		expect(splitKeys("packall --version\rpackall --help\r")).toEqual([
			"packall --version",
			"\r",
			"packall --help",
			"\r",
		]);
	});
});

describe("typing", () => {
	it("echoes exactly what was typed, and nothing else", () => {
		const { editor, output } = feed("packall react");

		expect(editor.line).toBe("packall react");
		expect(editor.cursor).toBe(13);
		expect(output).toBe("packall react");
	});

	it("erases in place when backspacing at the end of the line", () => {
		const { editor, output } = feed("\u007f", feed("abc").editor);

		expect(editor.line).toBe("ab");
		expect(output).toBe("\b \b");
	});

	it("repaints when the tail of the line has to move", () => {
		const typed = feed("abc").editor;
		const moved = feed(`${ESC}[D`, typed).editor;
		const { editor, output } = feed("X", moved);

		expect(editor.line).toBe("abXc");
		expect(editor.cursor).toBe(3);
		expect(output).toBe(`${CLEAR_LINE}${PROMPT}abXc${ESC}[1D`);
	});

	it("does nothing at all for a key it has no answer for", () => {
		const { editor, output } = feed(`${ESC}[5~`, feed("abc").editor);

		expect(editor.line).toBe("abc");
		expect(output).toBe("");
	});
});

describe("submitting", () => {
	it("returns the trimmed line and records it", () => {
		const { editor, submitted } = feed("  packall --help  \r");

		expect(submitted).toEqual(["packall --help"]);
		expect(editor.line).toBe("");
		expect(editor.history).toEqual(["packall --help"]);
	});

	it("does not record a line identical to the one above it", () => {
		const first = feed("packall --help\r").editor;
		const { editor } = feed("packall --help\r", first);

		expect(editor.history).toEqual(["packall --help"]);
	});

	it("records nothing for an empty line", () => {
		const { editor, submitted } = feed("\r");

		expect(submitted).toEqual([""]);
		expect(editor.history).toEqual([]);
	});

	it("abandons the line on Ctrl-C, keeping the history", () => {
		const typed = feed("packall --help\rpackall rea").editor;
		const { editor, output, submitted } = feed("\u0003", typed);

		expect(submitted).toEqual([""]);
		expect(output).toBe("^C\r\n");
		expect(editor.line).toBe("");
		expect(editor.history).toEqual(["packall --help"]);
	});

	it("puts `^C` after the whole line, not at the caret", () => {
		const midLine = feed(`${ESC}[D${ESC}[D`, feed("abc").editor).editor;

		expect(feed("\u0003", midLine).output).toBe(`${ESC}[2C^C\r\n`);
	});
});

describe("history", () => {
	const twoCommands = feed("packall --version\rpackall --help\r").editor;

	it("walks back through it, newest first", () => {
		const once = feed(`${ESC}[A`, twoCommands);
		expect(once.editor.line).toBe("packall --help");
		expect(once.output).toBe(`${CLEAR_LINE}${PROMPT}packall --help`);

		const twice = feed(`${ESC}[A`, once.editor);
		expect(twice.editor.line).toBe("packall --version");
	});

	it("stops at the oldest entry rather than wrapping", () => {
		const { editor } = feed(`${ESC}[A${ESC}[A${ESC}[A${ESC}[A`, twoCommands);

		expect(editor.line).toBe("packall --version");
	});

	it("restores what was half-typed on the way back down", () => {
		const halfTyped = feed("packall loda", twoCommands).editor;
		const { editor } = feed(`${ESC}[A${ESC}[A${ESC}[B${ESC}[B`, halfTyped);

		expect(editor.line).toBe("packall loda");
		expect(editor.browsing).toBeUndefined();
	});

	it("ignores Down when nothing is being browsed", () => {
		expect(feed(`${ESC}[B`, twoCommands).output).toBe("");
	});
});

describe("moving and deleting", () => {
	const abc = feed("packall react").editor;

	it("refuses to move past either end", () => {
		expect(feed(`${ESC}[C`, abc).output).toBe("");
		expect(feed(`${ESC}[D`, feed("\u0001", abc).editor).output).toBe("");
	});

	it("jumps to the start and back to the end", () => {
		const home = feed("\u0001", abc);
		expect(home.editor.cursor).toBe(0);
		expect(home.output).toBe(`${ESC}[13D`);

		const end = feed("\u0005", home.editor);
		expect(end.editor.cursor).toBe(13);
		expect(end.output).toBe(`${ESC}[13C`);
	});

	it("kills back to the start and forward to the end", () => {
		const middle = feed("\u0001", abc).editor;
		const forward = feed(`${ESC}[C${ESC}[C${ESC}[C${ESC}[C${ESC}[C${ESC}[C${ESC}[C`, middle);

		expect(feed("\u000b", forward.editor).editor.line).toBe("packall");
		expect(feed("\u0015", forward.editor).editor.line).toBe(" react");
	});

	it("deletes a word at a time with Ctrl-W", () => {
		expect(feed("\u0017", abc).editor.line).toBe("packall ");
		expect(feed("\u0017\u0017", abc).editor.line).toBe("");
	});

	it("deletes forward under the caret", () => {
		const home = feed("\u0001", abc).editor;

		expect(feed(`${ESC}[3~`, home).editor.line).toBe("ackall react");
	});
});
