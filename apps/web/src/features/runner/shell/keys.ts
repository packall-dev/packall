import type { TerminalKey } from "@/lib/browser";
import { splitKeys } from "./line";

const ESCAPE = "\u001b";

/**
 * Control characters that have a name of their own. Checked before the Ctrl-letter range, which
 * would read `\r` as Ctrl-M. `\r` is `return` and `
 * ` is `enter`, as `readline` names them.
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
		// Shift-Tab is a sequence of its own rather than a modifier.
		Z: "tab",
	}),
);

/** Sequences ending in `~`, which carry a number. */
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
 * A whole chunk of input, as one key each. A prompt assembles its answer a character at a time, so
 * a pasted run is expanded by code point.
 */
export const decodeKeys = (data: string): ReadonlyArray<TerminalKey> =>
	splitKeys(data).flatMap((key) =>
		key.length > 1 && !key.startsWith(ESCAPE) ? [...key].map(decodeKey) : decodeKey(key),
	);

/**
 * One key, as `splitKeys` cut it.
 *
 * The names are the ones `readline`'s keypress parser produces, because Effect's
 * prompts are written against them. A missing or misnamed entry fails silently:
 * the key does nothing, which looks like a prompt ignoring it on purpose.
 */
export const decodeKey = (sequence: string): TerminalKey => {
	if (sequence.length > 1 && sequence.startsWith(ESCAPE)) return decodeEscape(sequence);

	const control = nameByControl.get(sequence);
	if (control !== undefined) return named(control, NONE, printable(sequence));

	// The letter is the offset from 0x01.
	const code = sequence.codePointAt(0);
	if (code !== undefined && code >= 1 && code <= 26) {
		return named(String.fromCodePoint(code + 96), { ...NONE, ctrl: true });
	}

	// A key with no name. `input` carries the character, which is all a prompt needs.
	return {
		input: sequence,
		name: /^[\da-z]$/i.test(sequence) ? sequence.toLowerCase() : "",
		ctrl: false,
		meta: false,
		shift: /^[A-Z]$/.test(sequence),
	};
};

/** CSI (`\u001b[`), SS3 (`\u001bO`), or the next key with Alt held. */
const decodeEscape = (sequence: string): TerminalKey => {
	const introducer = sequence[1];
	if (introducer !== "[" && introducer !== "O") {
		return { ...decodeKey(sequence.slice(1)), meta: true };
	}

	const body = sequence.slice(2);
	const final = body.at(-1);
	if (final === undefined) return named("escape", NONE);

	// `\u001b[1;5C`: a code, then the modifier mask. Cursor keys usually arrive with neither.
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
 * The modifier parameter, a bitmask offset by one: `2` is shift, `3` alt, `5` ctrl, `6` ctrl-shift.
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
 * The character a key typed, if any. Text prompts append `input` verbatim, so Return and Backspace
 * have none.
 */
const printable = (sequence: string): string | undefined =>
	sequence >= " " && sequence !== "\u007f" ? sequence : undefined;
