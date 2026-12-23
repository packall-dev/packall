/** The prompt, and the two columns it occupies. */
export const PROMPT = "\u001b[2m$\u001b[0m ";

/** The CLI's own repaint: back to column one, then wipe the row. */
export const CLEAR_LINE = "\r\u001b[2K";

/**
 * The keys this editor knows by name. Platforms differ in whether backspace is `\u007f` or `\b` and
 * return is `\r` or `
 * `, so each has two spellings.
 */
const Key = {
	Return: "\r",
	LineFeed: "\n",
	Backspace: "\u007f",
	BackspaceAlt: "\b",
	Interrupt: "\u0003",
	KillToStart: "\u0015",
	KillToEnd: "\u000b",
	KillWord: "\u0017",
	Home: "\u0001",
	End: "\u0005",
	Up: "\u001b[A",
	Down: "\u001b[B",
	Right: "\u001b[C",
	Left: "\u001b[D",
	HomeCsi: "\u001b[H",
	EndCsi: "\u001b[F",
	HomeTilde: "\u001b[1~",
	EndTilde: "\u001b[4~",
	Delete: "\u001b[3~",
} as const;

/** Exported because a running command answers it too. */
export const INTERRUPT: string = Key.Interrupt;

export type Editor = {
	/**
	 * What is drawn in front of the line. Held in the state because `cd` changes the working
	 * directory it names.
	 */
	readonly prompt: string;
	readonly line: string;
	/** An index into `line`. */
	readonly cursor: number;
	/** Submitted lines, oldest first. */
	readonly history: ReadonlyArray<string>;
	/** Position in `history` while browsing it; absent means editing a fresh line. */
	readonly browsing: number | undefined;
	/** What was being typed when browsing began, restored on the way back down. */
	readonly draft: string;
};

export const emptyEditor: Editor = {
	prompt: PROMPT,
	line: "",
	cursor: 0,
	history: [],
	browsing: undefined,
	draft: "",
};

/** What a keystroke did. `Submit` covers both Return and Ctrl-C, which submits an empty line. */
export type KeyResult =
	| { readonly _tag: "Edit"; readonly editor: Editor; readonly output: string }
	| {
			readonly _tag: "Submit";
			readonly editor: Editor;
			readonly output: string;
			/** The line as typed, trimmed. Empty when the line was abandoned. */
			readonly line: string;
	  };

/**
 * Splits a chunk of input into individual keys. A run of printable characters stays one key, so a
 * pasted command repaints once.
 */
export const splitKeys = (data: string): ReadonlyArray<string> => {
	const keys: Array<string> = [];
	let at = 0;

	while (at < data.length) {
		const char = data[at];
		if (char === undefined) break;

		if (char === "\u001b") {
			const end = escapeEnd(data, at);
			keys.push(data.slice(at, end));
			at = end;
			continue;
		}

		if (isControl(char)) {
			keys.push(char);
			at += 1;
			continue;
		}

		let end = at;
		while (end < data.length) {
			const next = data[end];
			if (next === undefined || next === "\u001b" || isControl(next)) break;
			end += 1;
		}

		keys.push(data.slice(at, end));
		at = end;
	}

	return keys;
};

export const applyKey = (editor: Editor, key: string): KeyResult => {
	if (key === Key.Return || key === Key.LineFeed) return submit(editor);
	if (key === Key.Interrupt) return abandon(editor);

	if (key === Key.Backspace || key === Key.BackspaceAlt) return backspace(editor);
	if (key === Key.Delete) return forwardDelete(editor);
	if (key === Key.KillToStart) return killToStart(editor);
	if (key === Key.KillToEnd) return killToEnd(editor);
	if (key === Key.KillWord) return killWord(editor);

	if (key === Key.Left) return moveTo(editor, editor.cursor - 1);
	if (key === Key.Right) return moveTo(editor, editor.cursor + 1);
	if (key === Key.Home || key === Key.HomeCsi || key === Key.HomeTilde) return moveTo(editor, 0);
	if (key === Key.End || key === Key.EndCsi || key === Key.EndTilde) {
		return moveTo(editor, editor.line.length);
	}

	if (key === Key.Up) return recallOlder(editor);
	if (key === Key.Down) return recallNewer(editor);

	// Any other control character or escape sequence would put unprintable bytes in the line.
	if (key.startsWith("\u001b") || isControl(key)) return edit(editor, "");

	return insert(editor, key);
};

const isControl = (char: string): boolean => char < " " || char === "\u007f";

/**
 * Where an escape sequence ends. CSI (`\u001b[`) and SS3 (`\u001bO`) run until a byte in the
 * `@`–`~` range. Anything else is at most two characters.
 */
const escapeEnd = (data: string, start: number): number => {
	const second = data[start + 1];
	if (second !== "[" && second !== "O") return start + (second === undefined ? 1 : 2);

	let at = start + 2;
	while (at < data.length) {
		const char = data[at];
		at += 1;
		if (char !== undefined && char >= "@" && char <= "~") return at;
	}

	return at;
};

const edit = (editor: Editor, output: string): KeyResult => ({ _tag: "Edit", editor, output });

/**
 * Redraws the prompt and the whole line. Used only when the tail of the line moved, because typing
 * at the end needs a character or two.
 */
const repaint = (editor: Editor): string => `${CLEAR_LINE}${render(editor)}`;

/**
 * The prompt and the line under it, with the caret in place. The session draws this when it has
 * nothing left to do, so a half-typed line survives a run started from the page.
 */
export const render = (editor: Editor): string => {
	const back = editor.line.length - editor.cursor;
	return `${editor.prompt}${editor.line}${back === 0 ? "" : `\u001b[${back}D`}`;
};

const withLine = (editor: Editor, line: string, cursor: number): Editor => ({
	...editor,
	line,
	cursor,
});

/** Skips an empty line and a repeat of the last one. */
export const remember = (history: ReadonlyArray<string>, line: string): ReadonlyArray<string> =>
	line.length === 0 || history.at(-1) === line ? history : [...history, line];

const submit = (editor: Editor): KeyResult => {
	const line = editor.line.trim();
	const history = remember(editor.history, line);

	return {
		_tag: "Submit",
		editor: { ...emptyEditor, prompt: editor.prompt, history },
		output: "\r\n",
		line,
	};
};

const abandon = (editor: Editor): KeyResult => ({
	_tag: "Submit",
	editor: { ...emptyEditor, prompt: editor.prompt, history: editor.history },
	// `^C` goes at the end of the line, as a shell puts it.
	output: `${right(editor.line.length - editor.cursor)}^C\r\n`,
	line: "",
});

const right = (columns: number): string => (columns === 0 ? "" : `\u001b[${columns}C`);

const insert = (editor: Editor, text: string): KeyResult => {
	const line = editor.line.slice(0, editor.cursor) + text + editor.line.slice(editor.cursor);
	const next = withLine(editor, line, editor.cursor + text.length);

	return edit(next, next.cursor === line.length ? text : repaint(next));
};

const backspace = (editor: Editor): KeyResult => {
	if (editor.cursor === 0) return edit(editor, "");

	const line = editor.line.slice(0, editor.cursor - 1) + editor.line.slice(editor.cursor);
	const next = withLine(editor, line, editor.cursor - 1);

	return edit(next, next.cursor === line.length ? "\b \b" : repaint(next));
};

const forwardDelete = (editor: Editor): KeyResult => {
	if (editor.cursor === editor.line.length) return edit(editor, "");

	const line = editor.line.slice(0, editor.cursor) + editor.line.slice(editor.cursor + 1);
	const next = withLine(editor, line, editor.cursor);

	return edit(next, repaint(next));
};

const killToStart = (editor: Editor): KeyResult => {
	if (editor.cursor === 0) return edit(editor, "");

	const next = withLine(editor, editor.line.slice(editor.cursor), 0);
	return edit(next, repaint(next));
};

const killToEnd = (editor: Editor): KeyResult => {
	if (editor.cursor === editor.line.length) return edit(editor, "");

	const next = withLine(editor, editor.line.slice(0, editor.cursor), editor.cursor);
	return edit(next, repaint(next));
};

/** Ctrl-W, which deletes back over any run of spaces and then over a word. */
const killWord = (editor: Editor): KeyResult => {
	const head = editor.line.slice(0, editor.cursor).replace(/\S+\s*$/, "");
	if (head.length === editor.cursor) return edit(editor, "");

	const next = withLine(editor, head + editor.line.slice(editor.cursor), head.length);
	return edit(next, repaint(next));
};

const moveTo = (editor: Editor, cursor: number): KeyResult => {
	if (cursor < 0 || cursor > editor.line.length) return edit(editor, "");

	const distance = cursor - editor.cursor;
	if (distance === 0) return edit(editor, "");

	const output = distance > 0 ? right(distance) : `\u001b[${-distance}D`;
	return edit({ ...editor, cursor }, output);
};

const recallOlder = (editor: Editor): KeyResult => {
	if (editor.history.length === 0) return edit(editor, "");

	const at = editor.browsing === undefined ? editor.history.length - 1 : editor.browsing - 1;
	if (at < 0) return edit(editor, "");

	const line = editor.history[at];
	if (line === undefined) return edit(editor, "");

	const next: Editor = {
		...editor,
		line,
		cursor: line.length,
		browsing: at,
		// Kept from the first step up, so walking back down restores what was half-typed.
		draft: editor.browsing === undefined ? editor.line : editor.draft,
	};

	return edit(next, repaint(next));
};

const recallNewer = (editor: Editor): KeyResult => {
	if (editor.browsing === undefined) return edit(editor, "");

	const at = editor.browsing + 1;
	const isPastEnd = at >= editor.history.length;
	const line = isPastEnd ? editor.draft : editor.history[at];
	if (line === undefined) return edit(editor, "");

	const next: Editor = {
		...editor,
		line,
		cursor: line.length,
		browsing: isPastEnd ? undefined : at,
	};

	return edit(next, repaint(next));
};
