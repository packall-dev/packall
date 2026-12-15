import { TerminalCapabilities } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";

import { outputEntries, type BundleContext, type Resolution } from "@packall/core";
import { safeConfigText } from "./config-output.js";
import { InputError } from "./input/input-error.js";
import { select } from "./prompts/choice.js";
import type { Tty } from "./tty.js";

function checkDestination(
	tty: Tty.Service,
	file: string,
	resolution: Resolution,
	options: BundleContext,
) {
	const { path } = tty;
	for (const entry of outputEntries(resolution, options)) {
		const relative = path.relative(path.resolve(tty.cwd, options.outDir, entry), file);
		if (
			!relative ||
			(!path.isAbsolute(relative) &&
				relative !== ".." &&
				!relative.startsWith(".." + path.sep))
		)
			return Effect.fail(
				new InputError("Choose a --save-config path outside the bundle outputs."),
			);
	}
	return Effect.void;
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
		const shown = safeConfigText(target) ? target : "<redacted>";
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
			write,
			check: (resolution: Resolution, options: BundleContext) =>
				checkDestination(tty, file, resolution, options),
		};
	});
}
