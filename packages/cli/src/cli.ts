import { Command } from "effect/cli";

import { bundleCommand } from "./commands.js";
import { cliConfig } from "./configs/cli.config.js";

/** The runnable CLI. */
export const cli = Command.run(bundleCommand, { version: cliConfig.version });
