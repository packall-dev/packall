import { Command } from "effect/unstable/cli";

import type { BundleCommand } from "./command.js";
import { makeBundleCommand } from "./command.js";
import { cliConfig } from "./configs/cli.config.js";
import { Ecosystem } from "./enums/ecosystem.js";

/** The root command: `packall`, which bundles from every ecosystem. */
export const bundleCommand = makeBundleCommand({ name: cliConfig.name });

/** `npmb`: the same command, fixed to npm. */
export const npmbCommand = makeBundleCommand({ name: "npmb", ecosystem: Ecosystem.Npm });

/** Every command the package installs. */
export const bundleCommands: ReadonlyArray<BundleCommand> = [bundleCommand, npmbCommand];

/** The runnable CLI. */
export const cli = Command.run(bundleCommand, { version: cliConfig.version });
