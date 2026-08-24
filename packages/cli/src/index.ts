/**
 * `packall` — the CLI, also usable as a library.
 *
 * Exported so the command, the renderer and the summary formatters can be
 * driven from tests or embedded in another tool without spawning a process.
 * This is the package's whole public API.
 */

export { bundleCommand, cli } from "./command.js";
export type { Config } from "./config.js";
export { VERSION } from "./constants.js";

// The command surface as data, for anything that presents it rather than parses
// it — documentation, or a form that composes a command. The parser is built
// from these same values, so the two cannot describe different tools.
export type { FlagDependency, FlagDescriptor, FlagType } from "./descriptors.js";
export {
	DEFAULT_LAYOUT_PROMPT_THRESHOLD,
	descriptors,
	flagDescriptors,
	FlagGroup,
	specsDescriptor,
} from "./descriptors.js";
export { flags, specsArgument } from "./flags.js";

export type { LoadedNpmrc } from "./npmrc.js";
export { Npmrc } from "./npmrc.js";
export { Transport } from "./transport.js";
export { announcePlatform, Tty } from "./tty.js";

export { ForceMode } from "./enums/force-mode.js";
export { OverwriteAnswer } from "./enums/overwrite-answer.js";

export type { LockfileCandidate, LockfilePolicy, PinnedLockfile } from "./input/lockfile.js";
export { importerPath, lockfileCandidates, parseLockfilePolicy } from "./input/lockfile.js";
export { parsePlatforms } from "./input/platforms.js";
export type { ResolvedInput } from "./input/specs.js";
export { collectInput, specsWithLockfileError } from "./input/specs.js";

export type { LayoutDecision, LayoutInput } from "./prompts/layout.js";
export { chooseLayout, decideLayout } from "./prompts/layout.js";
export type { ForcePolicy, OverwritePlan } from "./prompts/overwrite.js";
export { parseForce, resolveOverwrites } from "./prompts/overwrite.js";
export { availablePlatforms, choosePlatforms } from "./prompts/platforms.js";

// `ProgressRenderer.Options` and `ProgressRenderer.Ticker` travel with the
// class through declaration merging, so the one name carries both.
export { ProgressRenderer } from "./renderer.js";

export type { CommandEcho, PinnedBy, TextInput } from "./summary.js";
export {
	equivalentCommand,
	formatError,
	quoteArgument,
	relativeToCwd,
	toJson,
	toText,
} from "./summary.js";

export { bar, bytes, duration, eta, fit, pluralize, seconds, truncateStart } from "./format.js";
