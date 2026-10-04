import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { InputFileOptions, InputFileResult } from "./ecosystem/ecosystem.js";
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

/**
 * Reads an input file as `ecosystems.default` reads it: one of that
 * ecosystem's manifests or lockfiles. No other ecosystem is tried.
 *
 * Fails with `UnrecognizedInputFileError` when the content is no file the
 * default ecosystem reads.
 */
export const readInputFile = (
	filePath: string,
	ecosystems: Ecosystems,
	options: InputFileOptions,
): Effect.Effect<
	InputFileResult,
	InvalidInputFileError | UnrecognizedInputFileError | LockfileError,
	FileSystem.FileSystem
> =>
	readInputContent(filePath).pipe(
		Effect.flatMap((content) =>
			Effect.fromResult(ecosystems.default.readInputFile(filePath, content, options)),
		),
	);

/** An error's message, or the value itself as text when it is not an error. */
export const describeError = (error: unknown): string =>
	error instanceof Error ? error.message : String(error);
