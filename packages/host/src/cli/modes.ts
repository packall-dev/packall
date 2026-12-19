import type { TerminalCapabilities } from "effect/cli";

import type { Config } from "./config.js";
import type { Tty } from "./tty.js";

type Interaction = Pick<Config, "json" | "yes" | "dryRun" | "nonInteractive">;

const automated = (flags: Interaction) => flags.json || flags.yes || flags.nonInteractive;

export const mayAsk = (flags: Interaction, available: boolean) =>
	available && !flags.dryRun && !automated(flags);

export const resolveModes = (
	flags: Interaction & Pick<Config, "accessible" | "color">,
	tty: Pick<Tty.Service, "isInteractive" | "canPrompt" | "stdoutIsTerminal" | "columns" | "env">,
) => {
	const env = tty.env ?? {};
	const ci = Boolean(env.CI && !/^(false|0)$/i.test(env.CI));
	const available = tty.isInteractive && tty.canPrompt && !ci;
	const plain = flags.accessible || env.TERM === "dumb" || ci;
	const styled = !plain && flags.color !== false && !env.NO_COLOR && env.FORCE_COLOR !== "0";
	// The bar, counters and ETA alone can use most of a narrow terminal.
	const rich = !plain && tty.columns >= 80;
	const capabilities: TerminalCapabilities.TerminalCapabilities = {
		canPrompt: mayAsk(flags, available),
		canAnimate: rich && available && !automated(flags),
		canColor: styled && tty.isInteractive,
	};
	return {
		json: flags.json,
		capabilities,
		// Only the progress line needs the width. Prompts erase by the terminal's own columns.
		canWizard: !plain && mayAsk(flags, available),
		colorHelp: styled && tty.stdoutIsTerminal === true,
	};
};
