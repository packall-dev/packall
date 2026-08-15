/**
 * Keystrokes, by name.
 *
 * `splitKeys` in `line.ts` already cuts a chunk of input into individual keys —
 * it has to, because the line editor answers `\u001b[A` as one thing. What a
 * prompt wants is the next step: not the bytes but the *name*, because Effect's
 * prompts are written against `up`, `down`, `return`, `backspace` and the rest,
 * and a browser has nothing that produces those. On Node they come from
 * `readline`'s keypress parser, which is where this table comes from too —
 * matching it is the point, since the prompts are the same prompts.
 *
 * Pure, and separate from the routing for the same reason `line.ts` is: the
 * table is the part that is wrong in ways you cannot see by looking at a page.
 * A missing entry does not throw or draw anything odd — the key silently does
 * nothing, which is indistinguishable from a prompt that ignored it on purpose.
 */

import type { TerminalKey } from "@/lib/browser";
import { splitKeys } from "./line";

const ESCAPE = "\u001b";

/**
 * Control characters that have a name of their own.
 *
 * Checked before the Ctrl-letter range below, which most of them fall inside:
 * `\r` is 0x0d, so without this it would arrive as Ctrl-M. Both spellings of
 * backspace are here for the same reason `line.ts` has both.
 *
 * `\r` is `return` and `\n` is `enter` — they are different names for the same
 * key and every prompt accepts either, but they are the names `readline`
 * produces and a table that renames them is a table somebody has to check.
 */
const nameByControl: ReadonlyMap<string, string> = new Map(
	Object.entries({
		"\r": "return",
		"\n": "enter",
		"\t": "tab",
		"\b": "backspace",
		"\u007f": "backspace",
		"\u001b": "escape",
		" ": "space",
	}),
);

/**
 * Sequences ending in a letter: the arrows, and the keys around them.
 *
 * `\u001b[A` and `\u001bOA` are the same key in the two modes a terminal can be
 * in, so the final byte is what is read and the `[`/`O` is not.
 */
const nameByFinal: ReadonlyMap<string, string> = new Map(
	Object.entries({
		A: "up",
		B: "down",
		C: "right",
		D: "left",
		E: "clear",
		F: "end",
		H: "home",
		P: "f1",
		Q: "f2",
		R: "f3",
		S: "f4",
		// Shift-Tab, which says so by being a different sequence rather than by
		// carrying a modifier.
		Z: "tab",
	}),
);

/** Sequences ending in `~`, which name themselves with a number instead. */
const nameByCode: ReadonlyMap<string, string> = new Map(
	Object.entries({
		"1": "home",
		"2": "insert",
		"3": "delete",
		"4": "end",
		"5": "pageup",
		"6": "pagedown",
		"11": "f1",
		"12": "f2",
		"13": "f3",
		"14": "f4",
		"15": "f5",
		"17": "f6",
		"18": "f7",
		"19": "f8",
		"20": "f9",
		"21": "f10",
		"23": "f11",
		"24": "f12",
	}),
);

type Modifiers = {
	readonly ctrl: boolean;
	readonly meta: boolean;
	readonly shift: boolean;
};

const NONE: Modifiers = { ctrl: false, meta: false, shift: false };

/**
 * A whole chunk of input, as one key each.
 *
 * A run of printable characters is one key to the line editor — pasting a
 * command should repaint once, not once per character — but to a prompt it is
 * what it would have been if typed, because a prompt's answer is assembled a
 * character at a time. So the run is expanded here, by code point rather than
 * by index so that anything outside the basic plane survives.
 */
export const decodeKeys = (data: string): ReadonlyArray<TerminalKey> =>
	splitKeys(data).flatMap((key) =>
		key.length > 1 && !key.startsWith(ESCAPE) ? [...key].map(decodeKey) : decodeKey(key),
	);

/** One key, as `splitKeys` cut it. */
export const decodeKey = (sequence: string): TerminalKey => {
	if (sequence.length > 1 && sequence.startsWith(ESCAPE)) return decodeEscape(sequence);

	const control = nameByControl.get(sequence);
	if (control !== undefined) return named(control, NONE, printable(sequence));

	// Ctrl-A through Ctrl-Z, once the ones with names of their own are gone.
	// The letter is the offset from 0x01, which is how the byte was made.
	const code = sequence.codePointAt(0);
	if (code !== undefined && code >= 1 && code <= 26) {
		return named(String.fromCodePoint(code + 96), { ...NONE, ctrl: true });
	}

	// A letter, a digit, or something with no name at all — punctuation, or
	// anything from a keyboard this table has never heard of. Nameless is not a
	// failure: `input` carries the character, which is all a prompt wants of it.
	return {
		input: sequence,
		name: /^[\da-z]$/i.test(sequence) ? sequence.toLowerCase() : "",
		ctrl: false,
		meta: false,
		shift: /^[A-Z]$/.test(sequence),
	};
};

/**
 * CSI (`\u001b[`), SS3 (`\u001bO`), and Alt.
 *
 * Anything that is not one of the first two is the terminal's way of saying
 * "the next key, with Alt held" — including a lone Escape followed by nothing,
 * which `decodeKey` has already handled by name.
 */
const decodeEscape = (sequence: string): TerminalKey => {
	const introducer = sequence[1];
	if (introducer !== "[" && introducer !== "O") {
		return { ...decodeKey(sequence.slice(1)), meta: true };
	}

	const body = sequence.slice(2);
	const final = body.at(-1);
	if (final === undefined) return named("escape", NONE);

	// `\u001b[1;5C` — a code, then the modifier mask. Cursor keys usually arrive
	// with neither, which is why both halves are optional.
	const parameters = body.slice(0, -1).split(";");
	const modifiers = decodeModifiers(parameters[1]);

	if (final === "~") {
		const name = nameByCode.get(parameters[0] ?? "");
		return named(name ?? "", modifiers);
	}

	const name = nameByFinal.get(final);
	if (name === undefined) return named("", modifiers);

	return named(name, final === "Z" ? { ...modifiers, shift: true } : modifiers);
};

/**
 * The modifier parameter, which is a bitmask one greater than it looks.
 *
 * `2` is shift, `3` alt, `5` ctrl, `6` ctrl-shift, and so on up to 16 — one
 * number carrying three flags, offset by one so that "no modifier" can be
 * spelled by leaving the parameter out entirely.
 */
const decodeModifiers = (parameter: string | undefined): Modifiers => {
	const mask = Number.parseInt(parameter ?? "", 10) - 1;
	if (Number.isNaN(mask)) return NONE;

	return { shift: (mask & 1) !== 0, meta: (mask & 2) !== 0, ctrl: (mask & 4) !== 0 };
};

const named = (name: string, modifiers: Modifiers, input?: string | undefined): TerminalKey => ({
	input,
	name,
	ctrl: modifiers.ctrl,
	meta: modifiers.meta,
	shift: modifiers.shift,
});

/**
 * The character a key typed, if it typed one.
 *
 * Only for keys that put something on the screen, which is why Return and
 * Backspace have none: prompts that take text append `input` verbatim, so a
 * named key carrying its own bytes would type them into the answer.
 */
const printable = (sequence: string): string | undefined =>
	sequence >= " " && sequence !== "\u007f" ? sequence : undefined;
