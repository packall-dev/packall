import { CliConfig, CliError, CliOutput, type Command, Flag, GlobalFlag, Prompt } from "effect/cli";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { describeFailure, failureDocument } from "./failure.js";
import { redactText } from "./format.js";
import { resolveModes } from "./modes.js";
import { Tty } from "./tty.js";
import type { WizardRequest } from "./wizard.js";

/** The values a boolean flag reads as off. */
const OFF = new Set(["false", "no", "off", "0", "n"]);

// Only the last flag in a short cluster can consume a value.
const expandYes = (arg: string) => {
	if (arg.startsWith("--")) return arg.replace(/^--(no-)?y(?==|$)/, "--$1yes");
	if (!arg.startsWith("-")) return arg;
	const [cluster = ""] = arg.split("=", 1);
	if (cluster.endsWith("y")) return `--yes${arg.slice(cluster.length)}`;
	return cluster.includes("y") ? "--yes=true" : arg;
};

const requested = (args: ReadonlyArray<string>, name: string, fallback = false) => {
	let value = fallback;
	const flag = `--${name}`;
	for (const [index, raw] of args.entries()) {
		if (raw === "--") break;
		const arg = name === "yes" ? expandYes(raw) : raw;
		if (arg === flag) {
			value = !OFF.has(args[index + 1] ?? "");
		} else if (arg === `--no-${name}`) value = false;
		else if (arg.startsWith(`${flag}=`))
			value = !OFF.has(arg.slice(flag.length + 1).toLowerCase());
	}
	return value;
};

/**
 * Whether `args` ask for `--json`, read the way the parser reads a boolean
 * flag: the last of `--json`, `--json <value>`, `--json=<value>` and
 * `--no-json` wins, and nothing after `--` is a flag. `--json` followed by
 * `false`, `no`, `off`, `0` or `n` is off, as the parser takes that argument
 * as its value.
 * Read from the arguments themselves because a run that fails to parse has no
 * parsed flags to ask.
 */
export const jsonRequested = (args: ReadonlyArray<string>): boolean => requested(args, "json");

export type DiagnosticPolicy = {
	readonly files: ReadonlySet<string>;
	readonly secrets: ReadonlySet<string>;
};

export const FlagDiagnostics = Context.Reference<DiagnosticPolicy>(
	"@packall/host/FlagDiagnostics",
	{
		defaultValue: () => ({ files: new Set(), secrets: new Set() }),
	},
);

// A slashless FTP URL can also be a local filename. Hide it when it carries
// userinfo, a query or a fragment, while keeping names like ftp:notes.txt.
const containsUrl = (value: string) =>
	/(?:https?:|(?<![/\\])ftp:(?:[^/\\?#]+@|.*[?#])|[a-z][a-z\d+.-]+:[/\\])/i.test(
		value.replaceAll(/[\t\n\r]/g, ""),
	);

const safeDiagnostic = (error: CliError.NonShowHelpErrors, policy: DiagnosticPolicy) => {
	if (error._tag === "UnrecognizedOption" && containsUrl(error.option)) {
		return new CliError.UnrecognizedOption({ ...error, option: "<redacted>" });
	}
	if (error._tag !== "InvalidValue") return error;
	// A validator may quote the rejected value again in its expectation.
	if (error.kind === "flag" && policy.secrets.has(error.option))
		return new CliError.InvalidValue({
			kind: error.kind,
			option: error.option,
			value: "<redacted>",
			expected: "a valid value for this setting",
		});
	if (!containsUrl(error.value)) return error;
	// File errors repeat the URL as an absolute path. Normalization can
	// change separators or remove whole segments, so omit both copies.
	return new CliError.InvalidValue({
		kind: error.kind,
		option: error.option,
		value: "<redacted>",
		expected: policy.files.has(error.option) ? "a local file path" : redactText(error.expected),
	});
};

// Global actions run before Effect parses the command's own flags. The
// built-in wizard always redraws and does not check canPrompt itself.
const unavailableWizard = (reason: string) =>
	GlobalFlag.Action({
		flag: GlobalFlag.Wizard.flag.pipe(
			Flag.filter(
				() => false,
				() => reason,
			),
		),
		run: () => Effect.void,
	});

function wizardFor(
	command: Pick<Command.Command.Any, "annotations"> | undefined,
	interactive: boolean,
	onWizard?: (request: WizardRequest) => void,
) {
	if (!interactive)
		return unavailableWizard(
			"an interactive terminal with redraws enabled. Omit --wizard and pass the flags directly",
		);
	// Effect previews raw argv before parsing and prompts even for hidden aliases.
	if (!command || Context.get(command.annotations, FlagDiagnostics).secrets.size > 0)
		return unavailableWizard(
			"a command known to have no secret settings. Omit --wizard and provide settings through --config",
		);
	if (onWizard === undefined) return GlobalFlag.Wizard;
	return GlobalFlag.Action({
		flag: GlobalFlag.Wizard.flag,
		run: (enabled, context) =>
			Effect.sync(() => onWizard({ enabled, commandPath: context.commandPath })),
	});
}

export const layerPresenterWithWizard = (
	args: ReadonlyArray<string>,
	command: Pick<Command.Command.Any, "annotations"> | undefined,
	onWizard?: (request: WizardRequest) => void,
): Layer.Layer<never, never, Tty> =>
	Layer.unwrap(
		Effect.map(Tty, (tty) => {
			const { json, colorHelp, canWizard, capabilities } = resolveModes(
				{
					json: jsonRequested(args),
					nonInteractive: requested(args, "non-interactive"),
					yes: requested(args, "yes"),
					dryRun: requested(args, "dry-run"),
					accessible: requested(args, "accessible"),
					color: requested(args, "color", true),
				},
				tty,
			);
			const wizard = wizardFor(command, canWizard, onWizard);
			const diagnostics = CliOutput.defaultFormatter({ colors: capabilities.canColor });
			return Layer.mergeAll(
				CliConfig.layer({
					builtIns: GlobalFlag.BuiltIns.map((flag) =>
						flag === GlobalFlag.Wizard ? wizard : flag,
					),
				}),
				CliOutput.layer({
					...CliOutput.defaultFormatter({ colors: colorHelp }),
					formatErrors: diagnostics.formatErrors,
				}),
				Layer.succeed(Prompt.Theme)(Prompt.makeTheme({ colors: capabilities.canColor })),
				Layer.succeed(CliOutput.Presenter)({
					present: (event) => {
						if (event._tag !== "InvalidInvocation") {
							return CliOutput.defaultPresenter.present(event);
						}
						const policy = Context.get(event.helpDoc.annotations, FlagDiagnostics);
						const errors = event.errors.map((error) => safeDiagnostic(error, policy));
						if (!json) {
							return Effect.andThen(
								Console.error(diagnostics.formatHelpDoc(event.helpDoc)),
								Console.error(diagnostics.formatErrors(errors)),
							);
						}
						const [first] = errors;
						const failure = describeFailure(first, tty);
						const message = errors.map((error) => redactText(error.message)).join("\n");
						return Effect.sync(() =>
							tty.write(`${failureDocument({ ...failure, message }, [])}\n`),
						);
					},
				}),
			);
		}),
	);

/**
 * Presents the parser's answers to `args`. A run that cannot be parsed writes
 * its help and then the error block to stderr, styled for that stream, and
 * nothing to stdout. With `--json`, it writes one failure document to stderr
 * instead. Both formats omit rejected secret values and URLs rejected by
 * file flags, including those supplied by ecosystem plugins. The wizard
 * requires an interactive terminal with redraws and a command without
 * secret settings. Pass the command to enable it, or use `runCommand`.
 */
export const layerPresenter = (
	args: ReadonlyArray<string>,
	command?: Pick<Command.Command.Any, "annotations">,
): Layer.Layer<never, never, Tty> => layerPresenterWithWizard(args, command);
