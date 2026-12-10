import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import type { IncludedFile, InputFileOptions, InputFileResult } from "./ecosystem/ecosystem.js";
import type { Ecosystems } from "./ecosystem/ecosystems.js";
import type { LockfileError, UnrecognizedInputFileError } from "./errors.js";
import { InvalidInputFileError } from "./errors.js";

/** Reads a file's text, or fails saying that it is missing or unreadable. */
export const readInputContent = (
	filePath: string,
): Effect.Effect<string, InvalidInputFileError, FileSystem.FileSystem> =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;

		const exists = yield* fs
			.exists(filePath)
			.pipe(
				Effect.mapError(
					(cause) => new InvalidInputFileError(filePath, "could not be read", { cause }),
				),
			);
		if (!exists) {
			return yield* Effect.fail(new InvalidInputFileError(filePath, "file does not exist"));
		}

		return yield* fs
			.readFileString(filePath)
			.pipe(
				Effect.mapError(
					(cause) => new InvalidInputFileError(filePath, "could not be read", { cause }),
				),
			);
	});

/** Where `from` finds a file it includes by `written`: absolute as written, or against its directory. */
const includedPath = (from: string, written: string, path: Path.Path): string =>
	path.normalize(path.isAbsolute(written) ? written : path.join(path.dirname(from), written));

/**
 * Reads every file `filePath` includes, as `ecosystem.includedFiles` names
 * them, and the ones those include, each once. The file itself is among them,
 * under the path it was given, so an include that leads back to it finds it.
 */
const readIncluded = (
	filePath: string,
	content: string,
	ecosystem: Ecosystems["default"],
): Effect.Effect<
	ReadonlyMap<string, IncludedFile>,
	InvalidInputFileError,
	FileSystem.FileSystem | Path.Path
> =>
	Effect.gen(function* () {
		const path = yield* Path.Path;
		const read = new Map([[path.normalize(filePath), { path: filePath, content }]]);
		const pending = [{ from: filePath, content }];
		for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
			for (const written of ecosystem.includedFiles(next.from, next.content)) {
				const included = includedPath(next.from, written, path);
				if (read.has(included)) continue;
				const text = yield* readInputContent(included);
				read.set(included, { path: included, content: text });
				pending.push({ from: included, content: text });
			}
		}
		return read;
	});

/**
 * Reads an input file as `ecosystems.default` reads it: one of that
 * ecosystem's manifests or lockfiles. No other ecosystem is tried. The files
 * it includes are read first, and the reader finds them through
 * `options.included`.
 *
 * Fails with `UnrecognizedInputFileError` when the content is no file the
 * default ecosystem reads, and with `InvalidInputFileError` when a file it
 * includes is missing or unreadable.
 */
export const readInputFile = (
	filePath: string,
	ecosystems: Ecosystems,
	options: InputFileOptions,
): Effect.Effect<
	InputFileResult,
	InvalidInputFileError | UnrecognizedInputFileError | LockfileError,
	FileSystem.FileSystem | Path.Path
> =>
	Effect.gen(function* () {
		const path = yield* Path.Path;
		const content = yield* readInputContent(filePath);
		const ecosystem = ecosystems.default;
		const included = yield* readIncluded(filePath, content, ecosystem);
		const withIncluded: InputFileOptions =
			included.size === 1
				? options
				: {
						...options,
						included: (from, written) =>
							included.get(includedPath(from, written, path)),
					};
		return yield* Effect.fromResult(ecosystem.readInputFile(filePath, content, withIncluded));
	});

/** An error's message, or the value itself as text when it is not an error. */
export const describeError = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);
