import { redactCredentials } from "@packall/cli-core";
import { formatBytes } from "@packall/core";
import { CAPACITY_BYTES } from "./file-system.js";

const LOCAL_RUNNERS: Readonly<Record<string, string>> = {
	packall: "npx @packall/cli",
	npmb: "npx --package @packall/npm npmb",
	pypib: "npx --package @packall/pypi pypib",
};

/**
 * What to do about a run that ran out of room, or stopped because it was about
 * to, printed after the error it failed with.
 *
 * The figures are this tab's: the filesystem's size is a number this page
 * chose. The ways out are the ones that change that arithmetic. Platform
 * binaries are often most of a large bundle, so narrowing `--platform` comes
 * first. Splitting the specs makes each run smaller, but only once the last
 * bundle is deleted, because finished bundles stay in the filesystem. A
 * workstation writes to disk, where none of this applies. A URL in the
 * command loses its credentials, as it does in every error.
 *
 * Colour marks the parts: a yellow heading, cyan actions and bold commands.
 * The commands stay in the normal foreground, not green, which the prompt's
 * `user@guest` already uses. The text reads the same with the escape codes
 * stripped.
 */
export const fullGuidance = (
	program: string,
	args: ReadonlyArray<string>,
	capacityBytes: number = CAPACITY_BYTES,
): string => {
	const runner = LOCAL_RUNNERS[program] ?? program;
	const quoted = args.map(shellArgument);
	const command = quoted.every((argument) => argument !== undefined)
		? bold([runner, ...quoted].join(" "))
		: `${runner}, with the arguments you gave here`;

	return [
		"",
		yellow("Out of room in this tab"),
		"This run ran out of room, or stopped because it was about to.",
		"",
		`Tab filesystem: ${formatBytes(capacityBytes)} · Download cutoff: about ${formatBytes(capacityBytes / 2)}`,
		"A run usually needs room for its downloads twice over, once for the files and",
		"once for the bundle. Bundles from earlier runs take room too.",
		"",
		cyan("Use fewer platforms"),
		`  ${bold("--platform linux-x64,win32-x64")}`,
		"",
		cyan("Split into smaller runs"),
		"  Download each bundle, then delete it (rm, or Delete in the Artifacts panel)",
		"  before the next run.",
		"",
		`${cyan("Run locally")} in bash, zsh or PowerShell`,
		`  ${command}`,
		"",
	].join("\n");
};

/** Bold yellow, the terminal's warning colour. */
const yellow = (text: string): string => `\u001b[1;33m${text}\u001b[0m`;

const cyan = (text: string): string => `\u001b[36m${text}\u001b[0m`;

const bold = (text: string): string => `\u001b[1m${text}\u001b[0m`;

/** An argument that needs no quoting in bash, zsh or PowerShell. */
const BARE_ARGUMENT = /^[\w./:=+-]+$/;

/** Printable ASCII other than the apostrophe, which single quotes keep literal in all three. */
const QUOTABLE_ARGUMENT = /^[\x20-\x26\x28-\x7e]*$/;

/**
 * `argument` as bash, zsh and PowerShell all read it back literally, or
 * `undefined` where no one spelling does.
 *
 * Single quotes turn off every expansion in all three, so `$HOME`, `$(…)` and
 * backticks stay as typed. Only printable ASCII is quoted: PowerShell also
 * ends a single-quoted string at the typographic quotes U+2018 to U+201B, and
 * the apostrophe is escaped differently in each shell. An argument holding
 * anything else gets no spelling, so a copied line cannot run a second command.
 */
const shellArgument = (argument: string): string | undefined => {
	if (!QUOTABLE_ARGUMENT.test(argument)) return;
	// A qualified package such as npm:ms@2 is not URL userinfo.
	const shown = /https?:|:[/\\]/i.test(argument) ? redactCredentials(argument) : argument;
	return BARE_ARGUMENT.test(shown) ? shown : `'${shown}'`;
};
