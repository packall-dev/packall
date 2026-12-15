import { Argument, Command, Flag, TerminalCapabilities } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { Surface } from "./command.js";
import { configOutput, safeSchemaReference } from "./config-output.js";
import { describeFailure, exitCodeOf, failureDocument } from "./failure.js";
import { configSourceFlags, type sharedFlagsFor } from "./flags.js";
import { InputError } from "./input/input-error.js";
import { resolveModes } from "./modes.js";
import { errorTag } from "./summary.js";
import { Tty } from "./tty.js";
import { planConfigWrite } from "./write-config.js";

function report(json: boolean) {
	return (error: unknown) =>
		Tty.useSync((tty) => {
			const failure = describeFailure(error, tty);
			tty.write((json ? failureDocument(failure, []) : failure.message) + "\n");
			tty.exit(exitCodeOf(error), errorTag(error));
		});
}

function initResult(json: boolean, written: boolean) {
	if (json) return JSON.stringify({ ok: true, written }) + "\n";
	return written ? "Created configuration.\n" : "Configuration unchanged.\n";
}

export function configCommand(
	surface: Surface,
	flags: ReturnType<typeof sharedFlagsFor>,
	schemaUri?: string,
) {
	const { host } = surface;
	const { config, noConfig } = configSourceFlags();
	const { json, yes, nonInteractive, accessible, color, dryRun } = flags;
	const schema = Command.make("schema", {}, () =>
		Tty.useSync((tty) => tty.writeOut(JSON.stringify(host.configSchema(), null, 2) + "\n")),
	).pipe(Command.withDescription("Print the JSON Schema for this command's configuration"));
	const inspect = (action: "print" | "validate") =>
		Command.make(action, { config, noConfig, json }, (args) =>
			Effect.gen(function* () {
				const tty = yield* Tty;
				const resolved = yield* host.resolveConfig({
					cwd: tty.cwd,
					homeDir: tty.homeDir,
					userConfigDir: tty.userConfigDir,
					config: Option.getOrUndefined(args.config),
					noConfig: args.noConfig,
				});
				if (action === "print")
					tty.writeOut(
						JSON.stringify(configOutput(resolved, surface, "files"), null, 2) + "\n",
					);
				else tty.writeOut(args.json ? '{"ok":true}\n' : "Configuration is valid.\n");
			}).pipe(Effect.catch(report(args.json))),
		);
	const init = Command.make(
		"init",
		{
			path: Argument.String("path").pipe(Argument.optional),
			config,
			schema: Flag.String("schema").pipe(
				Flag.withDescription("Editor schema URI, relative to the new file or absolute"),
				Flag.optional,
			),
			yes,
			nonInteractive,
			accessible,
			color,
			dryRun,
			json,
		},
		(args) =>
			Effect.gen(function* () {
				const tty = yield* Tty;
				if (Option.isSome(args.path) && Option.isSome(args.config))
					return yield* Effect.fail(
						new InputError("Choose either a path or --config for the new file."),
					);
				const target =
					Option.getOrUndefined(args.path) ??
					Option.getOrUndefined(args.config) ??
					"packall.config.json";
				const $schema = Option.getOrUndefined(args.schema) ?? schemaUri;
				if ($schema !== undefined && !safeSchemaReference($schema))
					return yield* Effect.fail(
						new InputError(
							"Choose a schema reference without credentials, a query or a fragment.",
						),
					);
				const { capabilities } = resolveModes(args, tty);
				const written =
					!args.dryRun &&
					(yield* planConfigWrite(tty, target).pipe(
						Effect.provideService(
							TerminalCapabilities.TerminalCapabilities,
							capabilities,
						),
						Effect.flatMap((plan) => plan.write({ $schema })),
					));
				tty.writeOut(initResult(args.json, written));
			}).pipe(Effect.catch(report(args.json))),
	);
	return Command.make("config").pipe(
		Command.withDescription("Create and inspect configuration"),
		Command.withSubcommands([
			schema,
			init.pipe(Command.withDescription("Create a minimal configuration file")),
			inspect("print").pipe(
				Command.withDescription("Print merged file settings and their sources"),
			),
			inspect("validate").pipe(
				Command.withDescription("Validate configuration files without bundling"),
			),
		]),
	);
}
