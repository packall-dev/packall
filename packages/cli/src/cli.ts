import { Command } from "effect/cli";

import { cliConfig } from "@packall/cli-core";
import { bundleCommand } from "./commands.js";

/** The runnable CLI. */
export const cli = Command.run(bundleCommand, { version: cliConfig.version });
