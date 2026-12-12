import { CliError, CliOutput } from "effect/cli";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { describeFailure, failureDocument } from "./failure.js";
import { redactText } from "./format.js";
import { Tty } from "./tty.js";

/** The values a boolean flag reads as off. */
const OFF = new Set(["false", "no", "off", "0", "n"]);

/**
 * Whether `args` ask for `--json`, read the way the parser reads a boolean
 * flag: the last of `--json`, `--json <value>`, `--json=<value>` and
 * `--no-json` wins, and nothing after `--` is a flag. `--json` followed by
 * `false`, `no`, `off`, `0` or `n` is off, as the parser takes that argument
 * as its value.
 * Read from the arguments themselves because a run that fails to parse has no
 * parsed flags to ask.
 */
export const jsonRequested = (args: ReadonlyArray<string>): boolean => {
	let requested = false;
	for (const [index, arg] of args.entries()) {
		if (arg === "--") break;
		if (arg === "--json") requested = !OFF.has(args[index + 1] ?? "");
		else if (arg === "--no-json") requested = false;
		else if (arg.startsWith("--json=")) {
			requested = !OFF.has(arg.slice("--json=".length).toLowerCase());
		}
	}
	return requested;
};

export const FileFlags = Context.Reference<ReadonlySet<string>>("@packall/cli-core/FileFlags", {
	defaultValue: () => new Set(),
});

// A file error repeats the argument as an absolute path. Normalization can
// change separators or remove whole segments, so omit both copies of a URL.
const safeDiagnostic = (error: CliError.NonShowHelpErrors, fileFlags: ReadonlySet<string>) => {
	if (
		error._tag !== "InvalidValue" ||
		!fileFlags.has(error.option) ||
		!/(?:https?:|^\s*ftp:[^/\\?#]+@|[a-z][a-z\d+.-]+:[/\\])/i.test(error.value)
	) {
		return error;
	}
	return new CliError.InvalidValue({
		kind: error.kind,
		option: error.option,
		value: "<redacted>",
		expected: "a local file path",
	});
};

/**
 * Presents the parser's answers to `args`. A run that asked for `--json` and
 * could not be parsed writes one failure document to stderr instead of the
 * help and its error block. Both formats omit URLs rejected by file flags,
 * including those supplied by ecosystem plugins.
 */
export const layerPresenter = (args: ReadonlyArray<string>): Layer.Layer<never, never, Tty> =>
	Layer.effect(CliOutput.Presenter)(
		Effect.map(Tty, (tty) => ({
			present: (event) => {
				if (event._tag !== "InvalidInvocation") {
					return CliOutput.defaultPresenter.present(event);
				}
				const fileFlags = Context.get(event.helpDoc.annotations, FileFlags);
				const errors = event.errors.map((error) => safeDiagnostic(error, fileFlags));
				if (!jsonRequested(args)) {
					return CliOutput.defaultPresenter.present({ ...event, errors });
				}
				const [first] = errors;
				const failure = describeFailure(first, tty);
				const message = errors.map((error) => redactText(error.message)).join("\n");
				return Effect.sync(() =>
					tty.write(`${failureDocument({ ...failure, message }, [])}\n`),
				);
			},
		})),
	);
