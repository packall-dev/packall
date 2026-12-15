import { CliError } from "effect/cli";
import { isPlatformError } from "effect/PlatformError";

import type { ValueOf } from "@packall/core";
import {
	ArchiveError,
	AuthenticationError,
	FilesMissingError,
	FilesRefusedError,
	IntegrityError,
	InvalidInputFileError,
	InvalidSpecError,
	LockfileError,
	LockfileIncompleteError,
	LockfileOutOfDateError,
	NoMatchingVersionsError,
	OutputError,
	OutputProblem,
	PackageNotFoundError,
	PlatformThresholdError,
	RegistryResponseError,
	RegistryResponseUnavailableError,
	RegistryUnreachableError,
	UnrecognizedInputFileError,
	VersionConflictError,
	VersionNotFoundError,
} from "@packall/core";
import { ConfigError } from "../config-files.js";
import { redactSpecError, redactText, redactUrl } from "./format.js";
import { ExperimentalNotEnabledError, UnknownExperimentalError } from "./input/experimental.js";
import { InputError } from "./input/input-error.js";
import { relativeToCwd } from "./summary.js";
import type { Tty } from "./tty.js";

/** What failed, as `--json` names it. Each value is part of the public contract. */
export const ErrorCode = {
	UnknownFlag: "unknown_flag",
	DuplicateFlag: "duplicate_flag",
	MissingFlag: "missing_flag",
	MissingArgument: "missing_argument",
	UnexpectedArgument: "unexpected_argument",
	InvalidValue: "invalid_value",
	UnknownCommand: "unknown_command",
	InputInvalid: "input_invalid",
	ExperimentalNotEnabled: "experimental_not_enabled",
	InvalidSpec: "invalid_spec",
	InputFileInvalid: "input_file_invalid",
	LockfileInvalid: "lockfile_invalid",
	LockfileIncomplete: "lockfile_incomplete",
	LockfileOutOfDate: "lockfile_out_of_date",
	RegistryUnreachable: "registry_unreachable",
	RegistryUnavailable: "registry_unavailable",
	RegistryResponseInvalid: "registry_response_invalid",
	AuthenticationFailed: "authentication_failed",
	PackageNotFound: "package_not_found",
	VersionNotFound: "version_not_found",
	NoMatchingVersions: "no_matching_versions",
	VersionConflict: "version_conflict",
	PlatformThresholdExceeded: "platform_threshold_exceeded",
	IntegrityMismatch: "integrity_mismatch",
	FilesRefused: "files_refused",
	FilesMissing: "files_missing",
	OutputExists: "output_exists",
	OutputNameConflict: "output_name_conflict",
	OutputFailed: "output_failed",
	FilesystemFailed: "filesystem_failed",
	Internal: "internal",
} as const;

export type ErrorCode = ValueOf<typeof ErrorCode>;

/** How a run ends, as its process's exit code. */
export const ExitCode = {
	Success: 0,
	/** The run could not do what it was asked: a registry, a package, a file. */
	Failure: 1,
	/** The command line, or a spec, could not make a run. */
	Usage: 2,
	/** The user cancelled the run or input ended during a question. */
	Interrupted: 130,
} as const;

export type ExitCode = ValueOf<typeof ExitCode>;

/**
 * The exit code of a run that failed with `error`: `Usage` for a command line
 * the parser refused, for input that names nothing to bundle, for a spec
 * that does not parse and for `--experimental` refusing a run, `Failure` for
 * anything else. The parser's answer that
 * only shows the help is `Success`.
 */
export const exitCodeOf = (error: unknown): ExitCode => {
	if (CliError.isCliError(error)) {
		return error._tag === "ShowHelp" && error.errors.length === 0
			? ExitCode.Success
			: ExitCode.Usage;
	}
	return error instanceof ConfigError ||
		error instanceof InputError ||
		error instanceof InvalidSpecError ||
		error instanceof ExperimentalNotEnabledError ||
		error instanceof UnknownExperimentalError
		? ExitCode.Usage
		: ExitCode.Failure;
};

/** A value `context` may hold. */
type ContextValue = string | number | ReadonlyArray<string>;

/** A failure as `--json` reports it. */
export type Failure = {
	readonly code: ErrorCode;
	readonly message: string;
	/** Facts about the failure, each named and redacted. Never a copy of the error. */
	readonly context: Readonly<Record<string, ContextValue>>;
};

const outputCodeByProblem = {
	[OutputProblem.Exists]: ErrorCode.OutputExists,
	[OutputProblem.NameConflict]: ErrorCode.OutputNameConflict,
	[OutputProblem.Write]: ErrorCode.OutputFailed,
} as const satisfies Record<OutputProblem, ErrorCode>;

/** Drops the entries whose value is `undefined`. */
const defined = (
	entries: Readonly<Record<string, ContextValue | undefined>>,
): Readonly<Record<string, ContextValue>> =>
	Object.fromEntries(
		Object.entries(entries).flatMap(([key, value]) =>
			value === undefined ? [] : [[key, value]],
		),
	);

/** Shows a path as the text summary does. */
type ShowPath = (target: string) => string;

type Described = Pick<Failure, "code" | "context">;

/** Describes an error of one class, and answers `undefined` for any other. */
type Rule = (error: unknown, path: ShowPath) => Described | undefined;

/** A `Rule` for the errors `Class` constructs. */
const rule =
	<E>(
		Class: abstract new (...args: never) => E,
		describe: (error: E, path: ShowPath) => Described,
	): Rule =>
	(error, path) =>
		error instanceof Class ? describe(error, path) : undefined;

/** A `Rule` for the errors `Class` constructs, named `code` and placed by their `path`. */
const atPath = <E extends { readonly path: string }>(
	Class: abstract new (...args: never) => E,
	code: ErrorCode,
): Rule => rule(Class, (error, path) => ({ code, context: { path: path(error.path) } }));

/** How each error the engine and the input raise is described, one class to a rule. */
const rules: ReadonlyArray<Rule> = [
	rule(InvalidSpecError, (error) => ({
		code: ErrorCode.InvalidSpec,
		context: { spec: redactText(error.spec) },
	})),
	atPath(InvalidInputFileError, ErrorCode.InputFileInvalid),
	atPath(UnrecognizedInputFileError, ErrorCode.InputFileInvalid),
	atPath(LockfileError, ErrorCode.LockfileInvalid),
	atPath(LockfileIncompleteError, ErrorCode.LockfileIncomplete),
	atPath(LockfileOutOfDateError, ErrorCode.LockfileOutOfDate),
	rule(RegistryUnreachableError, (error) => ({
		code: ErrorCode.RegistryUnreachable,
		context: { registry: redactUrl(error.registry) },
	})),
	rule(RegistryResponseUnavailableError, (error) => ({
		code: ErrorCode.RegistryUnavailable,
		context: { registry: redactUrl(error.registry), name: error.packageName },
	})),
	rule(RegistryResponseError, (error) => ({
		code: ErrorCode.RegistryResponseInvalid,
		context: defined({ url: redactUrl(error.url), status: error.status }),
	})),
	rule(AuthenticationError, (error) => ({
		code: ErrorCode.AuthenticationFailed,
		context: { registry: redactUrl(error.registry), status: error.status },
	})),
	rule(PackageNotFoundError, (error) => ({
		code: ErrorCode.PackageNotFound,
		context: { name: error.packageName, registry: redactUrl(error.registry) },
	})),
	rule(VersionNotFoundError, (error) => ({
		code: ErrorCode.VersionNotFound,
		context: { name: error.packageName, version: error.version },
	})),
	rule(NoMatchingVersionsError, (error) => ({
		code: ErrorCode.NoMatchingVersions,
		context: defined({
			name: error.packageName,
			selector: redactText(error.selector),
			environment: error.environment,
		}),
	})),
	rule(VersionConflictError, (error) => ({
		code: ErrorCode.VersionConflict,
		context: defined({ name: error.packageName, environment: error.environment }),
	})),
	rule(PlatformThresholdError, (error) => ({
		code: ErrorCode.PlatformThresholdExceeded,
		context: { bytes: error.files.bytes, thresholdMb: error.files.threshold },
	})),
	rule(IntegrityError, (error) => ({
		code: ErrorCode.IntegrityMismatch,
		context: defined({
			name: error.packageName,
			version: error.version,
			filename: error.filename,
		}),
	})),
	rule(FilesRefusedError, (error) => ({
		code: ErrorCode.FilesRefused,
		context: { name: error.packageName, version: error.version },
	})),
	rule(FilesMissingError, (error) => ({
		code: ErrorCode.FilesMissing,
		context: { name: error.packageName, version: error.version },
	})),
	rule(OutputError, (error, path) => ({
		code: outputCodeByProblem[error.problem],
		context: defined({
			path: path(error.path),
			files: error.problem === OutputProblem.Exists ? error.existing : undefined,
		}),
	})),
	atPath(ArchiveError, ErrorCode.OutputFailed),
	rule(ConfigError, () => ({ code: ErrorCode.InvalidValue, context: { flag: "--config" } })),
	rule(InputError, () => ({ code: ErrorCode.InputInvalid, context: {} })),
	rule(ExperimentalNotEnabledError, (error) => ({
		code: ErrorCode.ExperimentalNotEnabled,
		context: { features: error.features },
	})),
	rule(UnknownExperimentalError, () => ({
		code: ErrorCode.InvalidValue,
		context: { flag: "--experimental" },
	})),
];

/** The code and context of an error the command-line parser raised. */
// What a user typed can hold a URL, as a flag run into its value does:
// `--registryhttps://user:token@host`.
const parserFailure = (error: CliError.CliError): Pick<Failure, "code" | "context"> => {
	switch (error._tag) {
		case "UnrecognizedOption":
			return { code: ErrorCode.UnknownFlag, context: { flag: redactText(error.option) } };
		case "DuplicateOption":
			return { code: ErrorCode.DuplicateFlag, context: { flag: redactText(error.option) } };
		case "MissingOption":
			return { code: ErrorCode.MissingFlag, context: { flag: redactText(error.option) } };
		case "MissingArgument":
			return {
				code: ErrorCode.MissingArgument,
				context: { argument: redactText(error.argument) },
			};
		case "UnexpectedArgument":
			return { code: ErrorCode.UnexpectedArgument, context: {} };
		case "InvalidValue":
			return {
				code: ErrorCode.InvalidValue,
				context:
					error.kind === "flag"
						? { flag: redactText(error.option) }
						: { argument: redactText(error.option) },
			};
		case "UnknownSubcommand":
			return { code: ErrorCode.UnknownCommand, context: {} };
		default:
			return { code: ErrorCode.InvalidValue, context: {} };
	}
};

const failureUrls = (error: unknown): ReadonlyArray<string> => {
	if (error instanceof RegistryResponseError) return [error.url];
	if (error instanceof PackageNotFoundError) return error.asked;
	if (error instanceof LockfileOutOfDateError) {
		return [error.registry, ...error.missing.flatMap((pin) => pin.registry ?? [])];
	}
	for (const Class of [
		AuthenticationError,
		RegistryUnreachableError,
		RegistryResponseUnavailableError,
		VersionNotFoundError,
		NoMatchingVersionsError,
	]) {
		if (error instanceof Class && error.registry !== undefined) return [error.registry];
	}
	return [];
};

export const redactFailureText = (error: unknown, text: string): string => {
	// A space inside a query looks like the end of a URL in prose. Mask known
	// URLs first, longest first in case one registry prefixes another.
	const urls = new Set(failureUrls(error));
	for (const url of [...urls].toSorted((a, b) => b.length - a.length)) {
		if (url === "") continue;
		const shown = redactUrl(url);
		if (shown !== url) text = text.replaceAll(url, () => shown);
	}
	return redactText(text);
};

/**
 * `error` as `--json` reports it: a stable code, the message redacted, and
 * the facts a script can act on. A path is shown as the text summary shows
 * it, and a URL loses its credentials, query and fragment.
 */
export const describeFailure = (cause: unknown, tty: Tty.Service): Failure => {
	const error = cause instanceof InvalidSpecError ? redactSpecError(cause) : cause;
	const message = redactFailureText(
		error,
		error instanceof Error ? error.message : String(error),
	);
	if (CliError.isCliError(error)) return { ...parserFailure(error), message };
	const path: ShowPath = (target) => relativeToCwd(target, tty);
	for (const describe of rules) {
		const described = describe(error, path);
		if (described !== undefined) return { ...described, message };
	}
	const code = isPlatformError(error) ? ErrorCode.FilesystemFailed : ErrorCode.Internal;
	return { code, message, context: {} };
};

/**
 * The document a failed `--json` run writes as the last line of stderr: one
 * line of JSON holding the failure and the warnings the run had collected.
 */
export const failureDocument = (failure: Failure, warnings: ReadonlyArray<string>): string =>
	JSON.stringify({
		ok: false,
		error: failure,
		warnings: [...new Set(warnings.map(redactText))],
	});
