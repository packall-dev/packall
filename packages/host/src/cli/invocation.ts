import { Command, Prompt } from "effect/cli";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Terminal from "effect/Terminal";

import type { BundleCommand } from "./command.js";
import { ToolVersion } from "./command.js";
import { redactCredentials } from "./format.js";
import { layerPresenter, layerPresenterWithWizard } from "./presenter.js";
import { inputEnded } from "./prompts/choice.js";
import { unstyled, unstyledWizard } from "./prompts/focus.js";
import { Tty } from "./tty.js";
import type { WizardRequest } from "./wizard.js";
import { runWizard, stripWizardArgs } from "./wizard.js";

// Wizard previews shell-quote arguments containing spaces and escape an
// apostrophe as '"'"'. Keep each URL together, including spaces in userinfo.
const redactPreview = (text: string) =>
	text.replaceAll(/'(?:'"'"'|[^'])*'|[^\s\p{Cc}]+/gu, (word) => {
		if (!word.includes(":")) return word;
		if (word.startsWith("'") && word.endsWith("'"))
			return "'" + redactCredentials(word.slice(1, -1)) + "'";
		return redactCredentials(word);
	});

const isShorthandWizard = <Requirements>(
	command: BundleCommand<Requirements>,
	args: ReadonlyArray<string>,
): boolean =>
	command.subcommands.length > 0 &&
	args[0] !== "pack" &&
	args[0] !== "plugin" &&
	args[0] !== "config";

const runWizardSession = <Requirements>(
	command: BundleCommand<Requirements>,
	args: ReadonlyArray<string>,
	effectiveArgs: ReadonlyArray<string>,
	version: string,
	wizardRequest: WizardRequest,
	display: Terminal.Terminal,
) =>
	Effect.gen(function* () {
		const theme = yield* Prompt.Theme.pipe(Effect.provide(layerPresenter(args, command)));
		const wizard = Terminal.make({
			...display,
			display: (frame) => display.display(theme.colors ? frame : unstyledWizard(frame)),
		});
		const console = yield* Console.Console;
		const diagnostics: Console.Console = Object.assign(Object.create(console), {
			log: (...parts: ReadonlyArray<unknown>) => {
				const text = redactPreview(parts.join(" "));
				console.error(theme.colors ? text : unstyled(text));
			},
		});
		const result = yield* runWizard(command, {
			commandPath: wizardRequest.commandPath,
			args: effectiveArgs,
			version,
		}).pipe(
			Effect.provideService(Terminal.Terminal, wizard),
			Effect.provideService(Prompt.Theme, { ...theme, colors: true }),
			Effect.provideService(Console.Console, diagnostics),
			Effect.catchTag("QuitError", () =>
				Effect.provideService(inputEnded, Terminal.Terminal, display).pipe(
					Effect.as(undefined),
				),
			),
		);
		if (result === undefined || !result.run) return;
		diagnostics.log();
		const builtArgs = result.args.slice(1);
		return yield* Command.runWith(command, { version, renderErrors: false })(builtArgs).pipe(
			Effect.provideService(Terminal.Terminal, display),
			Effect.provide(layerPresenter(builtArgs, command)),
		);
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
		const version = Context.get(command.annotations, ToolVersion);
		// NodeTerminal reads the keyboard but draws on stdout, which may be a pipe.
		const display = Terminal.make({
			...terminal,
			columns: Effect.succeed(tty.columns),
			display: (text) => Effect.sync(() => tty.write(text)),
		});
		if (!hasWizard(args)) {
			return yield* Command.runWith(command, { version })(args).pipe(
				Effect.provideService(Terminal.Terminal, display),
				Effect.provide(layerPresenter(args, command)),
			);
		}

		// With visible subcommands Effect asks which command to run first. Keep
		// the shorthand wizard on the bundle flags, starting with the ecosystem.
		const effectiveArgs = isShorthandWizard(command, args) ? ["pack", ...args] : args;
		let wizardRequest: WizardRequest | undefined;
		yield* Command.runWith(command, { version })(effectiveArgs).pipe(
			Effect.provideService(Terminal.Terminal, display),
			Effect.provide(
				layerPresenterWithWizard(args, command, (request) => {
					wizardRequest = request;
				}),
			),
		);
		if (wizardRequest === undefined) return;
		if (!wizardRequest.enabled) {
			const stripped = stripWizardArgs(args);
			return yield* Command.runWith(command, { version })(stripped).pipe(
				Effect.provideService(Terminal.Terminal, display),
				Effect.provide(layerPresenter(stripped, command)),
			);
		}
		return yield* runWizardSession(
			command,
			args,
			effectiveArgs,
			version,
			wizardRequest,
			display,
		);
	});

const hasWizard = (args: ReadonlyArray<string>) => {
	for (const arg of args) {
		if (arg === "--") break;
		if (/^--(?:no-)?wizard(?:=|$)/.test(arg)) return true;
	}
	return false;
};
