import * as Cause from "effect/Cause";
import { CliOutput, Command, Prompt } from "effect/cli";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Terminal from "effect/Terminal";

import type { BundleCommand } from "./command.js";
import { ToolVersion } from "./command.js";
import { redactCredentials } from "./format.js";
import { layerPresenter } from "./presenter.js";
import { inputEnded } from "./prompts/choice.js";
import { unstyled, unstyledWizard } from "./prompts/focus.js";
import { Tty } from "./tty.js";

// Wizard previews shell-quote arguments containing spaces and escape an
// apostrophe as '"'"'. Keep each URL together, including spaces in userinfo.
const redactPreview = (text: string) =>
	text.replaceAll(/'(?:'"'"'|[^'])*'|[^\s\p{Cc}]+/gu, (word) => {
		if (!word.includes(":")) return word;
		if (word.startsWith("'") && word.endsWith("'"))
			return "'" + redactCredentials(word.slice(1, -1)) + "'";
		return redactCredentials(word);
	});

/**
 * Runs a bundling command with the arguments following its name. Installs
 * `layerPresenter` and keeps wizard questions and diagnostics on stderr.
 * The host supplies the terminal, console and command services.
 */
export const runCommand = <Requirements>(
	command: BundleCommand<Requirements>,
	args: ReadonlyArray<string>,
) =>
	Effect.gen(function* () {
		const tty = yield* Tty;
		const terminal = yield* Terminal.Terminal;
		// NodeTerminal reads the keyboard but draws on stdout, which may be a pipe.
		const display = Terminal.make({
			...terminal,
			columns: Effect.succeed(tty.columns),
			display: (text) => Effect.sync(() => tty.write(text)),
		});
		// With visible subcommands Effect asks which command to run first. Keep
		// the shorthand wizard on the bundle flags, starting with the ecosystem.
		const wizardRequested = hasWizard(args);
		const shorthand =
			wizardRequested &&
			command.subcommands.length > 0 &&
			args[0] !== "pack" &&
			args[0] !== "plugin" &&
			args[0] !== "config";
		const invoke = Command.runWith(command, {
			version: Context.get(command.annotations, ToolVersion),
		})(shorthand ? ["pack", ...args] : args);
		if (!wizardRequested)
			return yield* Effect.provideService(invoke, Terminal.Terminal, display);

		// The wizard catches QuitError and returns success. The input scope
		// closes with the original exit before that catch runs.
		let quit = false;
		const theme = yield* Prompt.Theme;
		const wizard = Terminal.make({
			...display,
			display: (frame) => display.display(theme.colors ? frame : unstyledWizard(frame)),
			readInput: Effect.tap(terminal.readInput, () =>
				Effect.addFinalizer((exit) =>
					Effect.sync(() => {
						if (Exit.isFailure(exit) && Terminal.isQuitError(Cause.squash(exit.cause)))
							quit = true;
					}),
				),
			),
		});

		// The built-in wizard logs its introduction and command preview directly.
		// Help, version and parse errors still go through the original console.
		const console = yield* Console.Console;
		const presenter = yield* CliOutput.Presenter;
		const diagnostics: Console.Console = Object.assign(Object.create(console), {
			log: (...parts: ReadonlyArray<unknown>) => {
				const text = redactPreview(parts.join(" "));
				console.error(theme.colors ? text : unstyled(text));
			},
		});
		yield* invoke.pipe(
			Effect.provideService(Terminal.Terminal, wizard),
			Effect.provideService(Prompt.Theme, { ...theme, colors: true }),
			Effect.provideService(CliOutput.Presenter, {
				present: (event) =>
					Effect.provideService(presenter.present(event), Console.Console, console),
			}),
			Effect.provideService(Console.Console, diagnostics),
		);
		if (quit) return yield* Effect.provideService(inputEnded, Terminal.Terminal, display);
	}).pipe(Effect.provide(layerPresenter(args, command)));

const hasWizard = (args: ReadonlyArray<string>) => {
	for (const arg of args) {
		if (arg === "--") break;
		if (/^--(?:no-)?wizard(?:=|$)/.test(arg)) return true;
	}
	return false;
};
