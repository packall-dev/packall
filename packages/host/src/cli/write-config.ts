import { TerminalCapabilities } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";

import { outputEntries } from "@packall/core";
import type { BundleContext, Resolution } from "@packall/core";
import type { ResolvedConfig } from "../config.js";
import type { Parsed, Surface } from "./command.js";
import { configOutput, safeConfigText } from "./config-output.js";
import { InputError } from "./input/input-error.js";
import { select } from "./prompts/choice.js";
import type { Tty } from "./tty.js";

function contains(path: Path.Path, parent: string, file: string) {
	const relative = path.relative(parent, file);
	return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep);
}

// Resolve existing ancestors even when the output or the configuration is new.
function destination(fs: FileSystem.FileSystem, path: Path.Path, file: string) {
	return Effect.gen(function* () {
		let ancestor = file;
		while (!(yield* fs.exists(ancestor))) {
			const parent = path.dirname(ancestor);
			if (parent === ancestor) break;
			ancestor = parent;
		}
		return path.resolve(yield* fs.realPath(ancestor), path.relative(ancestor, file));
	});
}

// Different names can refer to the same file even after realPath, as with hard links.
function sameFile(
	fs: FileSystem.FileSystem,
	previous: FileSystem.File.Info | undefined,
	planned: string,
) {
	if (!previous || Option.isNone(previous.ino)) return Effect.succeed(false);
	return Effect.map(
		fs.stat(planned),
		(info) => info.dev === previous.dev && Equal.equals(info.ino, previous.ino),
	);
}

function checkDestination(
	tty: Tty.Service,
	file: string,
	previous: FileSystem.File.Info | undefined,
	resolution: Resolution,
	options: BundleContext,
) {
	return Effect.gen(function* () {
		const { path } = tty;
		const fs = yield* FileSystem.FileSystem;
		const out = path.resolve(tty.cwd, options.outDir);
		// An alternate mount may preserve its spelling all the way to the nested file.
		const entries = outputEntries(resolution, options, previous ? "recursive" : "top");
		const overlaps = (target: string, directory: string) =>
			contains(path, target, directory) ||
			entries.some((entry) => contains(path, path.join(directory, entry), target));
		const conflict = Effect.fail(
			new InputError(
				"Choose a --save-config file outside the bundle outputs and their ancestors.",
			),
		);
		if (overlaps(file, out)) return yield* conflict;
		const target = yield* destination(fs, path, file);
		if (overlaps(target, yield* destination(fs, path, out))) return yield* conflict;
		// The entry itself can have a short name even when its parent is canonical.
		for (const entry of entries) {
			const planned = path.join(out, entry);
			if (!(yield* fs.exists(planned))) continue;
			if (contains(path, yield* fs.realPath(planned), target)) return yield* conflict;
			if (yield* sameFile(fs, previous, planned)) return yield* conflict;
		}
	});
}

function unchanged(before: FileSystem.File.Info, after: FileSystem.File.Info) {
	return (
		before.type === after.type &&
		before.dev === after.dev &&
		Equal.equals(before.ino, after.ino) &&
		before.size === after.size &&
		Equal.equals(before.mtime, after.mtime)
	);
}

export function planConfigWrite(tty: Tty.Service, target: string) {
	return Effect.gen(function* () {
		if (!target.trim())
			return yield* Effect.fail(new InputError("Expected a configuration file path."));
		const fs = yield* FileSystem.FileSystem;
		const file = tty.path.resolve(tty.cwd, target);
		const directory = tty.path.dirname(file);
		const shown = safeConfigText(target, true) ? target : "<redacted>";
		const previous = (yield* fs.exists(file)) ? yield* fs.stat(file) : undefined;
		let keep = false;
		if (previous) {
			const { canPrompt } = yield* TerminalCapabilities.TerminalCapabilities;
			if (previous.type !== "File")
				return yield* Effect.fail(
					new InputError(`Expected a regular configuration file at ${shown}.`),
				);
			if (!canPrompt)
				return yield* Effect.fail(
					new InputError(
						`Configuration already exists at ${shown}. Choose a new path or confirm replacement interactively.`,
					),
				);
			keep = yield* select({
				message: `Configuration already exists at ${shown}.`,
				choices: [
					{ title: "Keep the existing file", value: true },
					{ title: "Replace the configuration file", value: false },
				],
			});
		}
		const write = (document: object) =>
			Effect.scoped(
				Effect.gen(function* () {
					if (keep) return false;
					yield* fs.makeDirectory(directory, { recursive: true });
					const staging = yield* fs.makeTempDirectoryScoped({
						directory,
						prefix: ".packall-",
					});
					const temporary = tty.path.join(staging, "config.json");
					yield* fs.writeFileString(temporary, JSON.stringify(document, null, 2) + "\n", {
						mode: 0o600,
					});
					if (previous) {
						if (!unchanged(previous, yield* fs.stat(file)))
							return yield* Effect.fail(
								new InputError(
									`Configuration changed at ${shown}. Run again to confirm replacement.`,
								),
							);
						yield* fs.rename(temporary, file);
					} else {
						// Linking publishes complete bytes and fails if another writer won the new name.
						yield* fs.link(temporary, file);
					}
					return true;
				}),
			);
		return {
			directory,
			keep,
			write,
			check: (resolution: Resolution, options: BundleContext) =>
				checkDestination(tty, file, previous, resolution, options),
		};
	});
}

export function planBundleSave(
	tty: Tty.Service,
	parsed: Parsed,
	resolved: ResolvedConfig,
	surface: Surface,
	schemaUri?: string,
) {
	return Effect.gen(function* () {
		if (parsed.dryRun || Option.isNone(parsed.saveConfig)) return undefined;
		const plan = yield* planConfigWrite(tty, parsed.saveConfig.value);
		const document = configOutput(resolved, surface, {
			directory: plan.directory,
			path: tty.path,
			schemaUri,
		});
		// Omitting a redacted approval can restore a broader user policy on reload.
		for (const name of ["experimental", "experimentalPolicy"]) {
			const source = resolved.sources.harness[name];
			if (
				!plan.keep &&
				source &&
				source.kind !== "default" &&
				source.kind !== "user" &&
				!Object.hasOwn(document, name)
			)
				return yield* Effect.fail(
					new InputError(
						"Cannot use --save-config because the approval settings require redaction.",
					),
				);
		}
		return { check: plan.check, write: () => plan.write(document) };
	});
}
