export type { BundleCommand } from "./command.js";
export { makeBundleCommand } from "./command.js";
export type { Config, Program } from "./config.js";
export { cliConfig } from "./configs/cli.config.js";
export { USER_AGENT, VERSION } from "./constants.js";

// The command surface as data, for anything that presents it rather than parses
// it — documentation, or a form that composes a command. The parser is built
// from these same values, so the two cannot describe different tools.
export type {
	FlagDependency,
	FlagDescriptor,
	FlagDescriptors,
	FlagType,
	SharedDescriptors,
} from "./descriptors.js";
export {
	DEFAULT_LAYOUT_PROMPT_THRESHOLD,
	FlagGroup,
	formatAlias,
	sharedDescriptorsFor,
	specsDescriptor,
	specsDescriptorFor,
} from "./descriptors.js";
export { flagFor, sharedFlagsFor, specsArgumentFor } from "./flags.js";
export type { CommandHelp, EcosystemHelp, HelpSource } from "./help.js";

export type {
	BackendRun,
	BundleCommandInput,
	CommandDescriptors,
	EcosystemPlugin,
	FlagValue,
	FlagValues,
	OwnRun,
	PluginRun,
	RegistryBackend,
	RequirementsOf,
} from "./plugin.js";
export {
	defaultPlugin,
	definePlugin,
	descriptorsFor,
	namedEcosystem,
	usedEcosystems,
} from "./plugin.js";

export type { Failure } from "./failure.js";
export { describeFailure, ErrorCode, ExitCode, exitCodeOf, failureDocument } from "./failure.js";
export type { RunOutputs, SkippedSpec } from "./outputs.js";
export { ArtifactStatus, Outcome, SkipReason } from "./outputs.js";
export { runCommand } from "./invocation.js";
export { jsonRequested, layerPresenter } from "./presenter.js";

export { Transport } from "./transport.js";
export { announcePlatform, Tty } from "./tty.js";

export { ForceMode } from "./enums/force-mode.js";
export { OverwriteAnswer } from "./enums/overwrite-answer.js";

export type { LockfileCandidate, LockfilePolicy, PinnedLockfile } from "./input/lockfile.js";
export { importerPath, lockfileCandidates, parseLockfilePolicy } from "./input/lockfile.js";
export { ExperimentalNotEnabledError, UnknownExperimentalError } from "./input/experimental.js";
export { InputError } from "./input/input-error.js";
export { parsePlatforms } from "./input/platforms.js";
export type { ResolvedInput } from "./input/specs.js";
export { collectInput } from "./input/specs.js";

export type { LayoutDecision, LayoutInput } from "./prompts/layout.js";
export { chooseLayout, decideLayout } from "./prompts/layout.js";
export type { ForcePolicy, OverwritePlan } from "./prompts/overwrite.js";
export { parseForce, resolveOverwrites } from "./prompts/overwrite.js";
export type { PlatformChoice } from "./prompts/platforms.js";
export { availablePlatforms, choosePlatforms } from "./prompts/platforms.js";

// `ProgressRenderer.Options` and `ProgressRenderer.Ticker` travel with the
// class through declaration merging, so the one name carries both.
export { ProgressRenderer } from "./renderer.js";

export type { CommandEcho, PinnedBy, TextInput } from "./summary.js";
export {
	equivalentCommand,
	flagArguments,
	formatError,
	quoteArgument,
	relativeToCwd,
	specArgument,
	toJson,
	toText,
} from "./summary.js";

export {
	bar,
	bytes,
	duration,
	eta,
	fit,
	pluralize,
	redactCredentials,
	redactText,
	seconds,
	truncateStart,
} from "./format.js";
