import * as Cause from "effect/Cause";
import { CliOutput, Command } from "effect/cli";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Terminal from "effect/Terminal";

import type { BundleCommand } from "./command.js";
import { cliConfig } from "./configs/cli.config.js";
import { layerPresenter } from "./presenter.js";
import { inputEnded } from "./prompts/choice.js";
import { Tty } from "./tty.js";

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
		const invoke = Command.runWith(command, { version: cliConfig.version })(args);
		if (!hasWizard(args))
			return yield* Effect.provideService(invoke, Terminal.Terminal, display);

		// The wizard catches QuitError and returns success. The input scope
		// closes with the original exit before that catch runs.
		let quit = false;
		const wizard = Terminal.make({
			...display,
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
			log: (...parts: ReadonlyArray<unknown>) => console.error(...parts),
		});
		yield* invoke.pipe(
			Effect.provideService(Terminal.Terminal, wizard),
			Effect.provideService(CliOutput.Presenter, {
				present: (event) =>
					Effect.provideService(presenter.present(event), Console.Console, console),
			}),
			Effect.provideService(Console.Console, diagnostics),
		);
		if (quit) return yield* Effect.provideService(inputEnded, Terminal.Terminal, display);
	}).pipe(Effect.provide(layerPresenter(args)));

const hasWizard = (args: ReadonlyArray<string>) => {
	for (const arg of args) {
		if (arg === "--") break;
		if (/^--(?:no-)?wizard(?:=|$)/.test(arg)) return true;
	}
	return false;
};
