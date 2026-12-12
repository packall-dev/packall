import type * as Cause from "effect/Cause";
import { Prompt, TerminalCapabilities } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";

import { unstyledMenu } from "./focus.js";

type Question<A> = {
	readonly message: string;
	readonly choices: ReadonlyArray<Prompt.SelectChoice<A>>;
};

const indexesFor = (answer: string, count: number, multiple: boolean) => {
	const indexes = new Set<number>();
	if (multiple && (answer === "" || answer === "none")) return indexes;
	const parts = answer.split(",");
	if (!multiple && parts.length !== 1) return;
	for (const part of parts) {
		if (!/^[1-9]\d*$/.test(part.trim())) return;
		const index = Number(part) - 1;
		if (index >= count) return;
		indexes.add(index);
	}
	return indexes;
};

const printable = ({ key, input }: Terminal.UserInput) =>
	!key.ctrl && !key.meta && Option.isSome(input) && /^[ -~]+$/.test(input.value)
		? input.value
		: "";

// A closed key queue is distinct from Enter submitting an empty answer.
export const inputEnded = Effect.gen(function* () {
	const terminal = yield* Terminal.Terminal;
	yield* Effect.orDie(terminal.display("\nInput ended before an answer. Run cancelled.\n"));
	return yield* Effect.interrupt;
});

const readAnswer = (
	keys: Queue.Dequeue<Terminal.UserInput, Cause.Done>,
	write: (text: string) => Effect.Effect<void>,
) =>
	Effect.gen(function* () {
		let line = "";
		while (true) {
			const next = yield* Queue.take(keys);
			const { key } = next;

			if (key.name === "enter" || key.name === "return") {
				yield* write("\n");
				return line.trim().toLowerCase();
			}
			if (key.name === "backspace" && line.length > 0) {
				line = line.slice(0, -1);
				yield* write("\b \b");
			} else {
				const text = printable(next);
				if (!text) continue;
				line += text;
				yield* write(text);
			}
		}
	});

// Both hosts supply Terminal.readInput. A browser shell has no separate
// line reader, and Prompt.Text redraws the line on every keystroke.
const numbered = <A>({ message, choices }: Question<A>, multiple: boolean) =>
	Effect.scoped(
		Effect.gen(function* () {
			const terminal = yield* Terminal.Terminal;
			const keys = yield* terminal.readInput;
			const write = (text: string) => Effect.orDie(terminal.display(text));
			yield* write(`${message}\n`);
			for (const [index, choice] of choices.entries()) {
				yield* write(`${index + 1}. ${choice.title} ${choice.description ?? ""}\n`);
			}
			const hint = multiple
				? "Numbers separated by commas (Enter keeps all)"
				: "Number (Enter selects 1)";
			while (true) {
				yield* write(`${hint}, or cancel: `);
				const answer = yield* readAnswer(keys, write);
				if (answer === "cancel") return yield* Effect.interrupt;
				const indexes = indexesFor(
					!multiple && answer === "" ? "1" : answer,
					choices.length,
					multiple,
				);
				if (indexes !== undefined) return choices.filter((_, index) => indexes.has(index));
				yield* write("Invalid choice. ");
			}
		}),
	).pipe(Effect.catch(() => inputEnded));

export const select = <A>(question: Question<A>) =>
	Effect.gen(function* () {
		const { canAnimate, canColor } = yield* TerminalCapabilities.TerminalCapabilities;
		if (canAnimate)
			return yield* Prompt.run(
				Prompt.Select({ ...question, theme: { colors: canColor } }),
			).pipe(Effect.catchTag("QuitError", () => inputEnded));
		const [choice] = yield* numbered(question, false);
		if (choice === undefined) return yield* Effect.interrupt;
		return choice.value;
	});

export const multiSelect = <A>(question: Question<A>) =>
	Effect.gen(function* () {
		const { canAnimate, canColor } = yield* TerminalCapabilities.TerminalCapabilities;
		if (canAnimate) {
			const menu = Prompt.run(
				Prompt.MultiSelect({ ...question, theme: { colors: true } }),
			).pipe(Effect.catchTag("QuitError", () => inputEnded));
			return yield* canColor
				? menu
				: Effect.updateService(menu, Terminal.Terminal, unstyledMenu);
		}
		return (yield* numbered(question, true)).map((choice) => choice.value);
	});
