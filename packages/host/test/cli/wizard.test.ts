import * as Cause from "effect/Cause";
import { Prompt } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Terminal from "effect/Terminal";
import { describe, expect, it } from "vitest";

import { integerPrompt, parseIntegerInput } from "../../src/cli/prompts/integer.js";
import { stripWizardArgs } from "../../src/cli/wizard.js";

const toKey = (token: string): Terminal.UserInput => {
	switch (token) {
		case "\r":
			return {
				input: Option.none(),
				key: { name: "return", ctrl: false, meta: false, shift: false },
			};
		case "\b":
			return {
				input: Option.none(),
				key: { name: "backspace", ctrl: false, meta: false, shift: false },
			};
		case "\u0015":
			return {
				input: Option.none(),
				key: { name: "u", ctrl: true, meta: false, shift: false },
			};
		case "up":
		case "down":
			return {
				input: Option.none(),
				key: { name: token, ctrl: false, meta: false, shift: false },
			};
		default:
			return {
				input: Option.some(token),
				key: {
					name: /^[\da-z]$/i.test(token) ? token.toLowerCase() : "",
					ctrl: false,
					meta: false,
					shift: /^[A-Z]$/.test(token),
				},
			};
	}
};

const runPrompt = async (
	options: Parameters<typeof integerPrompt>[0],
	tokens: ReadonlyArray<string>,
	columns = 80,
) => {
	const frames: Array<string> = [];
	const terminal = Layer.effect(Terminal.Terminal)(
		Effect.gen(function* () {
			const input = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
			yield* Queue.offerAll(input, tokens.map(toKey));
			yield* Queue.end(input);
			return Terminal.make({
				columns: Effect.succeed(columns),
				rows: Effect.succeed(24),
				size: Effect.gen(function* () {
					const queue = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
					yield* Queue.offer(queue, { columns, rows: 24 });
					return queue;
				}),
				readInput: Effect.succeed(input),
				readLine: Effect.succeed(""),
				display: (text) => Effect.sync(() => void frames.push(text)),
			});
		}),
	);

	const exit = await Prompt.run(integerPrompt(options)).pipe(
		Effect.provide(
			Layer.mergeAll(
				terminal,
				FileSystem.layerNoop({}),
				Path.layer,
				Layer.succeed(Prompt.Theme)(Prompt.makeTheme({ colors: false })),
			),
		),
		Effect.runPromiseExit,
	);
	return { exit, output: frames.join("") };
};

const chars = (text: string): ReadonlyArray<string> => [...text];

describe("parseIntegerInput", () => {
	it.each([
		["0", 0],
		["1", 1],
		["12", 12],
		[" 3 ", 3],
	])("accepts valid count %j as %d", (raw, expected) => {
		expect(parseIntegerInput(raw, 0)).toEqual({ ok: true, value: expected });
	});

	it.each([
		"is-number@7.0.0",
		"react@18.2.0",
		"abc",
		"chalk",
		"jest",
		"-1",
		"1.5",
		"1e2",
		"1 2",
		"",
		"   ",
		"99999999999999999999",
	])("rejects invalid non-negative count %j", (raw) => {
		expect(parseIntegerInput(raw, 0)).toMatchObject({
			ok: false,
			message: expect.stringContaining("whole number 0 or greater"),
		});
	});

	it("enforces positive minimums for plugin list counts", () => {
		expect(parseIntegerInput("0", 1)).toMatchObject({
			ok: false,
			message: expect.stringContaining("1 or greater"),
		});
		expect(parseIntegerInput("1", 1)).toEqual({ ok: true, value: 1 });
	});
});

describe("integerPrompt", () => {
	it("preserves valid counts: default Enter, digits, multi-digit, and arrow stepping", async () => {
		const zero = await runPrompt({ message: "Spec (--spec) count", initial: 0, min: 0 }, [
			"\r",
		]);
		expect(Exit.isSuccess(zero.exit) && zero.exit.value).toBe(0);

		const one = await runPrompt(
			{ message: "Spec (--spec) count", initial: 0, min: 0 },
			chars("1\r"),
		);
		expect(Exit.isSuccess(one.exit) && one.exit.value).toBe(1);

		const twelve = await runPrompt(
			{ message: "Spec (--spec) count", initial: 0, min: 0 },
			chars("12\r"),
		);
		expect(Exit.isSuccess(twelve.exit) && twelve.exit.value).toBe(12);

		const stepped = await runPrompt({ message: "Spec (--spec) count", initial: 0, min: 0 }, [
			"down",
			"up",
			"up",
			"down",
			"\r",
		]);
		expect(Exit.isSuccess(stepped.exit) && stepped.exit.value).toBe(1);
	});

	it.each(["is-number@7.0.0", "chalk", "jest", "-1", "1.5"])(
		"rejects %j instead of reading digits or stepping",
		async (invalid) => {
			const { exit, output } = await runPrompt(
				{ message: "Spec (--spec) count", initial: 0, min: 0 },
				[...chars(invalid), "\r", "\r", ...chars("2\r")],
			);
			expect.soft(Exit.isSuccess(exit) && exit.value).toBe(2);
			expect.soft(output).toContain(invalid);
			expect.soft(output).toContain("Enter a whole number 0 or greater");
		},
	);

	it("lets backspace fix a typo after an error and lets Ctrl+U clear", async () => {
		const fixed = await runPrompt(
			{ message: "Spec (--spec) count", initial: 0, min: 0 },
			chars("1a\r\b\r"),
		);
		expect(Exit.isSuccess(fixed.exit) && fixed.exit.value).toBe(1);

		const cleared = await runPrompt({ message: "Spec (--spec) count", initial: 0, min: 0 }, [
			"\u0015",
			"\r",
			...chars("3\r"),
		]);
		expect(Exit.isSuccess(cleared.exit) && cleared.exit.value).toBe(3);
		expect(cleared.output).toContain("Enter a whole number 0 or greater");
	});

	it("cancels cleanly with QuitError on EOF after an invalid entry", async () => {
		const { exit, output } = await runPrompt(
			{ message: "Spec (--spec) count", initial: 0, min: 0 },
			chars("is-number@7.0.0\r"),
		);
		expect(Exit.isFailure(exit)).toBe(true);
		expect(Exit.isFailure(exit) && Terminal.isQuitError(Cause.squash(exit.cause))).toBe(true);
		expect(output).toContain("Enter a whole number 0 or greater");
	});

	it("erases wrapped error lines in a narrow terminal", async () => {
		const validOnly = await runPrompt(
			{ message: "Spec (--spec) count", initial: 0, min: 0 },
			chars("1\r"),
			20,
		);
		expect(Exit.isSuccess(validOnly.exit) && validOnly.exit.value).toBe(1);
		expect(validOnly.output.split("\u001b[").some((part) => /^\d+B/.test(part))).toBe(false);

		const { exit, output } = await runPrompt(
			{ message: "Spec (--spec) count", initial: 0, min: 0 },
			[...chars("is-number@7.0.0\r"), ...chars("1\r")],
			20,
		);
		expect(Exit.isSuccess(exit) && exit.value).toBe(1);
		// The error wraps to 3 rows at 20 columns; clearing it must step down past
		// those wrapped rows before erasing upward.
		expect(output).toContain("\u001b[3B");
		expect(output).toContain("\u001b[1A");
	});
});

describe("stripWizardArgs", () => {
	it("removes wizard flags before -- and keeps trailing operands intact", () => {
		expect(stripWizardArgs(["--wizard", "true", "ms@2.1.3", "--", "--wizard"])).toEqual([
			"ms@2.1.3",
			"--",
			"--wizard",
		]);
		expect(stripWizardArgs(["--wizard=true", "--no-wizard", "--layout", "single"])).toEqual([
			"--layout",
			"single",
		]);
	});

	it("matches Effect boolean literal casing and keeps uppercase positional YES", () => {
		expect(stripWizardArgs(["--wizard", "YES"])).toEqual(["YES"]);
		expect(stripWizardArgs(["--wizard", "True", "NO"])).toEqual(["True", "NO"]);
		expect(stripWizardArgs(["--no-wizard", "true"])).toEqual(["true"]);
	});
});
