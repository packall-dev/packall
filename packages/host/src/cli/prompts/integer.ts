import { Prompt } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Terminal from "effect/Terminal";

const ESC = "\u001b[";
const RESET = `${ESC}0m`;
const BOLD = `${ESC}1m`;
const ITALIC = `${ESC}3m`;
const UNDERLINE = `${ESC}4m`;
const CURSOR_LEFT = `${ESC}G`;
const CURSOR_SAVE = `${ESC}s`;
const CURSOR_RESTORE = `${ESC}u`;
const ERASE_LINE = `${ESC}2K`;
const BEEP = "\u0007";

type IntegerPromptOptions = {
	readonly message: string;
	readonly initial?: number | undefined;
	readonly min?: number | undefined;
	readonly max?: number | undefined;
};

type IntegerState = {
	readonly value: string;
	readonly replaceOnInput: boolean;
	readonly error: Option.Option<string>;
};

type ParseResult =
	| { readonly ok: true; readonly value: number }
	| { readonly ok: false; readonly message: string };

const integerMessage = (min?: number, max?: number): string => {
	if (min !== undefined && max !== undefined) {
		return `Enter a whole number between ${min} and ${max}.`;
	}
	if (min === 0) return "Enter a whole number 0 or greater (for example, 0 or 1).";
	if (min !== undefined) return `Enter a whole number ${min} or greater.`;
	if (max !== undefined) return `Enter a whole number ${max} or less.`;
	return "Enter a whole number.";
};

export const parseIntegerInput = (raw: string, min?: number, max?: number): ParseResult => {
	const trimmed = raw.trim();
	const pattern = min !== undefined && min >= 0 ? /^\d+$/ : /^-?\d+$/;
	if (!pattern.test(trimmed)) return { ok: false, message: integerMessage(min, max) };
	const value = Number(trimmed);
	const inBounds =
		Number.isSafeInteger(value) &&
		(min === undefined || value >= min) &&
		(max === undefined || value <= max);
	return inBounds ? { ok: true, value } : { ok: false, message: integerMessage(min, max) };
};

const style = (colors: boolean, text: string, ...codes: ReadonlyArray<string>): string =>
	colors && text.length > 0 ? `${codes.join("")}${text}${RESET}` : text;

const separate = (symbol: string, text: string): string =>
	symbol.length === 0 ? text : `${symbol} ${text}`;

const eraseLines = (rows: number): string => {
	let out = "";
	for (let i = 0; i < rows; i += 1) {
		out += ERASE_LINE + (i < rows - 1 ? `${ESC}1A` : "");
	}
	return rows > 0 ? out + CURSOR_LEFT : out;
};

const eraseText = (text: string, columns: number): string => {
	if (columns <= 0) return `${ERASE_LINE}${CURSOR_LEFT}`;
	let rows = 0;
	for (const line of text.split(/\r?\n/)) {
		rows += 1 + Math.floor(Math.max(line.length - 1, 0) / columns);
	}
	return eraseLines(rows);
};

const lineCount = (text: string, columns: number): number => {
	const parts = text.split(/\r?\n/);
	if (columns <= 0) return parts.length;
	let total = 0;
	for (const line of parts) total += Math.ceil(line.length / columns);
	return total;
};

const clearWithError = (promptText: string, columns: number, errorText: string): string => {
	if (errorText.length === 0) return eraseText(promptText, columns);
	return (
		`${ESC}${lineCount(errorText, columns)}B` +
		eraseText(`\n${errorText}`, columns) +
		eraseText(promptText, columns)
	);
};

const renderLine = (
	value: string,
	message: string,
	leading: string,
	trailing: string,
	colors: boolean,
	plain: boolean,
): string => {
	const prefix = separate(leading, plain ? message : style(colors, message, BOLD));
	const withTrailing = trailing.length === 0 ? prefix : `${prefix} ${trailing}`;
	return value.length === 0 ? withTrailing : `${withTrailing} ${value}`;
};

const printableChar = ({ key, input }: Terminal.UserInput): string | undefined => {
	if (key.ctrl || key.meta || Option.isNone(input)) return undefined;
	const text = input.value;
	// oxlint-disable-next-line no-control-regex -- Reject ASCII control characters so non-character keys cannot corrupt the buffer.
	if (text.length === 0 || /[\u0000-\u001f\u007f]/.test(text)) return undefined;
	return text;
};

const nextFrame = (
	value: string,
	replaceOnInput = false,
	error: Option.Option<string> = Option.none(),
): Prompt.Action<IntegerState, number> => ({
	_tag: "NextFrame",
	state: { value, replaceOnInput, error },
});

const clampInteger = (value: number, min?: number, max?: number): number => {
	const lower = min === undefined ? value : Math.max(value, min);
	return max === undefined ? lower : Math.min(lower, max);
};

const stepValue = (
	state: IntegerState,
	delta: 1 | -1,
	min?: number,
	max?: number,
): Prompt.Action<IntegerState, number> => {
	const current = parseIntegerInput(state.value, min, max);
	const base = current.ok ? current.value + delta : (min ?? 0) + (delta > 0 ? 0 : -1);
	const next = clampInteger(base, min, max);
	if (!Number.isSafeInteger(next) || (current.ok && next === current.value)) {
		return { _tag: "Beep" };
	}
	return nextFrame(String(next));
};

const submitValue = (
	state: IntegerState,
	options: IntegerPromptOptions,
): Prompt.Action<IntegerState, number> => {
	const parsed = parseIntegerInput(state.value, options.min, options.max);
	if (parsed.ok) return { _tag: "Submit", value: parsed.value };
	return nextFrame(state.value, true, Option.some(parsed.message));
};

const appendChar = (
	input: Terminal.UserInput,
	state: IntegerState,
): Prompt.Action<IntegerState, number> => {
	const text = printableChar(input);
	if (text === undefined) return { _tag: "Beep" };
	return nextFrame(state.replaceOnInput ? text : state.value + text);
};

const processKey = (
	input: Terminal.UserInput,
	state: IntegerState,
	options: IntegerPromptOptions,
): Prompt.Action<IntegerState, number> => {
	if (input.key.ctrl && input.key.name === "u") return nextFrame("");
	switch (input.key.name) {
		case "backspace":
			return state.value.length === 0
				? { _tag: "Beep" }
				: nextFrame(state.value.slice(0, -1));
		case "up":
			return stepValue(state, 1, options.min, options.max);
		case "down":
			return stepValue(state, -1, options.min, options.max);
		case "enter":
		case "return":
			return submitValue(state, options);
		default:
			return appendChar(input, state);
	}
};

/**
 * Prompts for an integer without silently stripping non-numeric characters
 * (unlike Effect's `Prompt.Int`, which parses prefixes with `parseInt` and maps
 * `j`/`k` to step keys). Invalid text stays visible with an error and is
 * replaced on the next typed character so retry takes one entry.
 */
export const integerPrompt = (options: IntegerPromptOptions): Prompt.Prompt<number> => {
	const initial = options.initial === undefined ? "" : String(options.initial);
	const initialState: IntegerState = {
		value: initial,
		replaceOnInput: initial.length > 0,
		error: Option.none(),
	};

	return Prompt.Custom<IntegerState, number>(initialState, {
		render: (_state, action) =>
			Effect.map(Prompt.Theme, (theme) => {
				if (action._tag === "Beep") return BEEP;
				if (action._tag === "Submit") {
					const leading = style(theme.colors, theme.tick, theme.successColor);
					const trailing = style(theme.colors, theme.ellipsis, theme.mutedColor);
					const submitted = style(
						theme.colors,
						String(action.value),
						theme.submittedColor,
					);
					return `${renderLine(submitted, options.message, leading, trailing, theme.colors, false)}\n`;
				}
				const next = action.state;
				const leading = style(theme.colors, theme.prefix, theme.primaryColor);
				const trailing = style(theme.colors, theme.pointerSmall, theme.mutedColor);
				const value = Option.isSome(next.error)
					? style(theme.colors, next.value, theme.errorColor)
					: style(theme.colors, next.value, UNDERLINE, theme.primaryColor);
				const line = renderLine(
					value,
					options.message,
					leading,
					trailing,
					theme.colors,
					false,
				);
				if (Option.isNone(next.error)) return line;
				const pointer = style(theme.colors, theme.pointerSmall, theme.errorColor);
				const errorLine = style(theme.colors, next.error.value, ITALIC, theme.errorColor);
				return `${line}${CURSOR_SAVE}\n${separate(pointer, errorLine)}${CURSOR_RESTORE}`;
			}),
		process: (input, state) => Effect.succeed(processKey(input, state, options)),
		clear: (state) =>
			Effect.gen(function* () {
				const terminal = yield* Terminal.Terminal;
				const columns = yield* terminal.columns;
				const theme = yield* Prompt.Theme;
				const promptText = renderLine(
					state.value,
					options.message,
					theme.prefix,
					theme.pointerSmall,
					false,
					true,
				);
				const errorText = Option.match(state.error, {
					onNone: () => "",
					onSome: (message) => separate(theme.pointerSmall, message),
				});
				return `${clearWithError(promptText, columns, errorText)}${ERASE_LINE}${CURSOR_LEFT}`;
			}),
	});
};
