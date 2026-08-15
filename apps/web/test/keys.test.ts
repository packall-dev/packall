/**
 * The key names, which are the whole of what a browser was missing.
 *
 * Effect's prompts are written against names — `up`, `return`, `backspace` —
 * and a page delivers bytes. Everything else about running a prompt here is
 * routing; this table is the part that can be quietly wrong, because a name
 * that does not match is a key that does nothing, which looks exactly like a
 * prompt ignoring it on purpose.
 *
 * So these assert against `readline`'s vocabulary rather than against anything
 * chosen here: the prompts are the CLI's own, and they answer to the names Node
 * produces.
 */
import { describe, expect, it } from "vitest";

import { decodeKey, decodeKeys } from "../src/features/runner/shell/keys";

const ESC = "\u001b";

describe("named keys", () => {
	it("names the two spellings of submit", () => {
		expect(decodeKey("\r").name).toBe("return");
		expect(decodeKey("\n").name).toBe("enter");
	});

	it("names both spellings of backspace", () => {
		expect(decodeKey("\u007f").name).toBe("backspace");
		expect(decodeKey("\b").name).toBe("backspace");
	});

	it("names tab, escape and space", () => {
		expect(decodeKey("\t").name).toBe("tab");
		expect(decodeKey(ESC).name).toBe("escape");
		expect(decodeKey(" ").name).toBe("space");
	});

	it("gives a name to the keys a select prompt moves with", () => {
		expect(decodeKey(`${ESC}[A`).name).toBe("up");
		expect(decodeKey(`${ESC}[B`).name).toBe("down");
		expect(decodeKey(`${ESC}[C`).name).toBe("right");
		expect(decodeKey(`${ESC}[D`).name).toBe("left");
	});

	it("reads the application-cursor spelling of the same keys", () => {
		expect(decodeKey(`${ESC}OA`).name).toBe("up");
		expect(decodeKey(`${ESC}OB`).name).toBe("down");
	});

	it("names the sequences that end in a number", () => {
		expect(decodeKey(`${ESC}[3~`).name).toBe("delete");
		expect(decodeKey(`${ESC}[1~`).name).toBe("home");
		expect(decodeKey(`${ESC}[4~`).name).toBe("end");
		expect(decodeKey(`${ESC}[5~`).name).toBe("pageup");
		expect(decodeKey(`${ESC}[6~`).name).toBe("pagedown");
	});

	it("leaves an unknown sequence nameless rather than guessing", () => {
		expect(decodeKey(`${ESC}[99~`)).toEqual({
			input: undefined,
			name: "",
			ctrl: false,
			meta: false,
			shift: false,
		});
	});
});

describe("control keys", () => {
	/**
	 * The one that has to be right: `Prompt` ends its queue on Ctrl-C and
	 * Ctrl-D, and it recognises them by *name plus modifier*. A Ctrl-C that
	 * arrived as a nameless control character would leave a prompt with no way
	 * out of it at all.
	 */
	it("reads Ctrl-C and Ctrl-D as a letter with the modifier set", () => {
		expect(decodeKey("\u0003")).toEqual({
			input: undefined,
			name: "c",
			ctrl: true,
			meta: false,
			shift: false,
		});
		expect(decodeKey("\u0004").name).toBe("d");
		expect(decodeKey("\u0004").ctrl).toBe(true);
	});

	it("does not read the named control characters as Ctrl-letters", () => {
		// `\r` is 0x0d, which is also Ctrl-M, and `\t` is Ctrl-I. The name wins.
		expect(decodeKey("\r").ctrl).toBe(false);
		expect(decodeKey("\t").ctrl).toBe(false);
	});

	it("reads Ctrl-U, which is how every prompt clears its answer", () => {
		expect(decodeKey("\u0015")).toEqual({
			input: undefined,
			name: "u",
			ctrl: true,
			meta: false,
			shift: false,
		});
	});
});

describe("modifiers", () => {
	it("reads the mask on a cursor key", () => {
		expect(decodeKey(`${ESC}[1;5C`)).toEqual({
			input: undefined,
			name: "right",
			ctrl: true,
			meta: false,
			shift: false,
		});
		expect(decodeKey(`${ESC}[1;2A`).shift).toBe(true);
		expect(decodeKey(`${ESC}[1;3B`).meta).toBe(true);
		expect(decodeKey(`${ESC}[1;6D`)).toMatchObject({ ctrl: true, shift: true });
	});

	it("reads shift-tab, which carries no mask at all", () => {
		expect(decodeKey(`${ESC}[Z`)).toMatchObject({ name: "tab", shift: true });
	});

	it("reads an Escape prefix as Alt on the key that follows", () => {
		expect(decodeKey(`${ESC}b`)).toMatchObject({ name: "b", meta: true });
	});

	it("marks a capital as shifted, as the terminal has no other way to say so", () => {
		expect(decodeKey("A")).toEqual({
			input: "A",
			name: "a",
			ctrl: false,
			meta: false,
			shift: true,
		});
	});
});

describe("the character that was typed", () => {
	/**
	 * `input` is appended verbatim by every prompt that takes text, so a named
	 * key carrying its own bytes types them into the answer — `[A` in a
	 * filename is the visible form of getting this wrong.
	 */
	it("is the character for anything printable, and absent for anything else", () => {
		expect(decodeKey("y").input).toBe("y");
		expect(decodeKey("-").input).toBe("-");
		expect(decodeKey(" ").input).toBe(" ");

		expect(decodeKey("\r").input).toBeUndefined();
		expect(decodeKey("\u007f").input).toBeUndefined();
		expect(decodeKey("\u0003").input).toBeUndefined();
		expect(decodeKey(`${ESC}[A`).input).toBeUndefined();
	});

	it("names a bare digit or letter, and leaves punctuation nameless", () => {
		expect(decodeKey("y").name).toBe("y");
		expect(decodeKey("7").name).toBe("7");
		expect(decodeKey("-").name).toBe("");
	});
});

describe("decodeKeys", () => {
	it("splits a chunk the way the session feeds it", () => {
		expect(decodeKeys(`${ESC}[B\r`).map((key) => key.name)).toEqual(["down", "return"]);
	});

	/**
	 * The line editor takes a pasted run as one key so that it repaints once.
	 * A prompt cannot: it assembles an answer a character at a time, so a paste
	 * has to arrive as the keystrokes it stands in for.
	 */
	it("expands a run of printable characters into one key each", () => {
		expect(decodeKeys("yes").map((key) => key.input)).toEqual(["y", "e", "s"]);
	});

	it("keeps a code point together when it is more than one unit", () => {
		expect(decodeKeys("é🙂").map((key) => key.input)).toEqual(["é", "🙂"]);
	});
});
