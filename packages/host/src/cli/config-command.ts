import { Argument, Command, Flag, TerminalCapabilities } from "effect/cli";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import { CONFIG_FILE_NAME, projectConfigInDir } from "../config-files.js";
import { validationErrorFor } from "../config.js";
import type { ResolvedConfig } from "../config.js";
import type { Surface } from "./command.js";
import { configOutput, safeSchemaReference } from "./config-output.js";
import { describeFailure, exitCodeOf, failureDocument } from "./failure.js";
import { configSourceFlags } from "./flags.js";
import type { sharedFlagsFor } from "./flags.js";
import { InputError } from "./input/input-error.js";
import { parsePlatforms } from "./input/platforms.js";
import { resolveModes } from "./modes.js";
import type { BundleCommandInput } from "./plugin.js";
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

function initTarget(tty: Tty.Service, path: Option.Option<string>, config: Option.Option<string>) {
	return Effect.gen(function* () {
		if (Option.isSome(path) && Option.isSome(config))
			return yield* Effect.fail(
				new InputError("Choose either a path or --config for the new file."),
			);
		const explicit = Option.getOrUndefined(path) ?? Option.getOrUndefined(config);
		if (explicit !== undefined) return explicit;
		const existing = yield* projectConfigInDir(tty.cwd, yield* FileSystem.FileSystem, tty.path);
		if (existing && existing !== tty.path.join(tty.cwd, CONFIG_FILE_NAME))
			return yield* Effect.fail(
				new InputError(
					"Found .packall/config.json. Choose an explicit destination to avoid creating two project configurations.",
				),
			);
		return CONFIG_FILE_NAME;
	});
}

function validatePlatforms(resolved: ResolvedConfig, command: BundleCommandInput<unknown>) {
	return Effect.gen(function* () {
		for (const layer of resolved.layers) {
			const values = layer.harness["platform"];
			if (!Array.isArray(values)) continue;
			yield* parsePlatforms(values, command.ecosystems).pipe(
				Effect.mapError(() =>
					validationErrorFor([
						{
							source: layer.kind,
							filePath: layer.path,
							path: ["platform"],
							message:
								"Unrecognised platform. Check the supported targets in --help.",
						},
					]),
				),
			);
		}
	});
}

export function configCommand(
	surface: Surface,
	flags: ReturnType<typeof sharedFlagsFor>,
	command: BundleCommandInput<unknown>,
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
				else {
					yield* validatePlatforms(resolved, command);
					tty.writeOut(args.json ? '{"ok":true}\n' : "Configuration is valid.\n");
				}
			}).pipe(Effect.catch(report(args.json))),
		);
	const init = Command.make(
		"init",
		{
			path: Argument.String("path").pipe(Argument.optional),
			config: config.pipe(
				Flag.withDescription("Destination file instead of the positional path"),
			),
			schema: Flag.String("schema").pipe(
				Flag.withDescription("Editor schema URI, relative to the new file or absolute"),
				Flag.optional,
			),
			yes,
			nonInteractive: nonInteractive.pipe(
				Flag.withDescription("Never prompt or replace an existing file"),
			),
			accessible,
			color,
			dryRun: dryRun.pipe(
				Flag.withDescription("Check the arguments without writing a configuration file"),
			),
			json,
		},
		(args) =>
			Effect.gen(function* () {
				const tty = yield* Tty;
				const target = yield* initTarget(tty, args.path, args.config);
				const $schema = Option.getOrUndefined(args.schema) ?? command.schemaUri;
				if ($schema !== undefined && !safeSchemaReference($schema))
					return yield* Effect.fail(
						new InputError(
							"Choose a schema without credentials or a query. Only local references can include an anchor or JSON Pointer.",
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
